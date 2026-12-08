/**
 * Editing one room's week: the working copy, automatic saving and reconciliation with changes
 * made elsewhere (another browser, another card).
 *
 * Saves name the revision they edit. When someone else saved first, the session merges day by
 * day; days changed on both sides differently become a conflict the user resolves ("theirs" or
 * "mine"). Nothing is lost silently.
 */

import { mergeWeeks, sameWeek } from "../core/merge";
import type { Week, Weekday } from "../core/schedule";
import type { ServerSchedule } from "./api";
import type { SaveCode, SaveResult } from "./store";

export type SessionStatus = "idle" | "pending" | "saving" | "saved" | "error" | "conflict";

export type Save = (week: Week, baseRev: number) => Promise<SaveResult>;

/** Wait after the last edit before saving, so that typing or nudging saves once. */
export const SAVE_DELAY_MS = 800;

export class EditSession {
  status: SessionStatus = "idle";
  conflicts: readonly Weekday[] = [];
  /** Why the last save failed; meaningful while `status` is "error". */
  errorCode: SaveCode = "connection";

  /** The version the working copy was derived from. */
  #base: ServerSchedule | null;
  /** The newest version the server has announced. */
  #latest: ServerSchedule | null;
  #working: Week | null;
  #inFlight: Week | null = null;
  /** A save request is on its way; never start a second one concurrently. */
  #saving = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #save: Save;
  readonly #onChange: () => void;

  constructor(server: ServerSchedule | null, save: Save, onChange: () => void) {
    this.#base = server;
    this.#latest = server;
    this.#working = server?.week ?? null;
    this.#save = save;
    this.#onChange = onChange;
  }

  /** The week the user sees and edits; null while the room has no plan. */
  get week(): Week | null {
    return this.#working;
  }

  /** Whether the working copy has changes the server does not have yet. */
  get dirty(): boolean {
    return this.#isDirty();
  }

  /** Replace the working copy and save it shortly. */
  edit(week: Week): void {
    this.#working = week;
    if (this.status !== "conflict") {
      if (!this.#saving) {
        this.status = "pending";
      }
      this.#schedule(SAVE_DELAY_MS);
    }
    this.#onChange();
  }

  /** Save pending changes now (when leaving the room or the page). */
  flush(): void {
    if (this.status === "pending") {
      this.#schedule(0);
    }
  }

  /** Try a failed save again. */
  retry(): void {
    if (this.status === "error") {
      this.status = "pending";
      this.#schedule(0);
      this.#onChange();
    }
  }

  /** Resolve a conflict with the server's version or with this one. */
  resolve(choice: "theirs" | "mine"): void {
    if (this.status !== "conflict" || this.#latest === null) {
      return;
    }
    this.conflicts = [];
    this.#base = this.#latest;
    if (choice === "theirs") {
      this.#working = this.#latest.week;
      this.status = "saved";
    } else {
      this.status = "pending";
      this.#schedule(0);
    }
    this.#onChange();
  }

  /** The server announced the room's current version. */
  serverUpdate(server: ServerSchedule | null): void {
    if (server === null || (this.#latest !== null && server.rev <= this.#latest.rev)) {
      return;
    }
    this.#latest = server;
    if (this.#inFlight !== null && sameWeek(server.week, this.#inFlight)) {
      // The announcement of our own save arrives before its reply.
      this.#base = server;
      return;
    }
    if (!this.#saving) {
      this.#reconcile();
    }
  }

  /** Stop timers; pending changes are saved first. */
  dispose(): void {
    if (this.status === "pending") {
      clearTimeout(this.#timer);
      void this.#run();
    }
  }

  // A method, not the getter: TypeScript narrows getter reads across awaits as if they were fields.
  #isDirty(): boolean {
    return (
      this.#working !== null && (this.#base === null || !sameWeek(this.#working, this.#base.week))
    );
  }

  #reconcile(): void {
    const latest = this.#latest;
    if (latest === null || (this.#base !== null && latest.rev <= this.#base.rev)) {
      return;
    }
    const working = this.#working;
    if (working === null || !this.#isDirty()) {
      this.#base = latest;
      this.#working = latest.week;
      this.#onChange();
      return;
    }
    const merged = mergeWeeks(this.#base?.week ?? null, working, latest.week);
    if (merged.conflicts.length > 0) {
      clearTimeout(this.#timer);
      this.status = "conflict";
      this.conflicts = merged.conflicts;
      this.#onChange();
      return;
    }
    this.#base = latest;
    this.#working = merged.week;
    if (sameWeek(merged.week, latest.week)) {
      this.status = "saved";
    } else {
      this.status = "pending";
      this.#schedule(0);
    }
    this.#onChange();
  }

  #schedule(delay: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      void this.#run();
    }, delay);
  }

  async #run(): Promise<void> {
    const week = this.#working;
    if (week === null || this.#saving || this.status === "conflict") {
      return;
    }
    if (!this.#isDirty()) {
      this.status = "saved";
      this.#onChange();
      return;
    }
    this.#inFlight = week;
    this.#saving = true;
    this.status = "saving";
    this.#onChange();
    const result = await this.#save(week, this.#base?.rev ?? 0);
    this.#inFlight = null;
    this.#saving = false;
    if (result.ok) {
      this.#base = { rev: result.rev, week };
      if (this.#latest === null || this.#latest.rev < result.rev) {
        this.#latest = this.#base;
      }
      this.status = this.#isDirty() ? "pending" : "saved";
      if (this.#isDirty()) {
        this.#schedule(SAVE_DELAY_MS);
      }
    } else if (result.code === "revision_conflict") {
      // The other version is (or soon will be) announced by the subscription.
      this.status = "pending";
      this.#reconcile();
    } else {
      this.status = "error";
      this.errorCode = result.code;
    }
    this.#onChange();
  }
}
