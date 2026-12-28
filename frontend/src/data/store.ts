/**
 * One subscription to the integration per Home Assistant connection, shared by every Termoplan
 * card on the page. It starts with the first card and stops a while after the last one leaves,
 * so switching dashboards or opening the card editor does not resubscribe each time.
 */

import { dumpWeek, type Week } from "../core/schedule";
import { type Info, parseUpdate, type RoomData } from "./api";
import type { HassConnection } from "./hass";

export type StoreError = "not_loaded" | "protocol" | "connection";

export type StoreState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly info: Info; readonly rooms: ReadonlyMap<string, RoomData> }
  | { readonly status: "error"; readonly error: StoreError };

export type SaveCode =
  "revision_conflict" | "unauthorized" | "invalid_schedule" | "unknown_room" | "connection";

export type SaveResult =
  | { readonly ok: true; readonly rev: number }
  | { readonly ok: false; readonly code: SaveCode; readonly message: string };

const SAVE_CODES: readonly string[] = [
  "revision_conflict",
  "unauthorized",
  "invalid_schedule",
  "unknown_room",
];
type ControlCode = "unauthorized" | "unknown_room" | "connection";

export type ControlResult =
  { readonly ok: true } | { readonly ok: false; readonly code: ControlCode };

const CONTROL_CODES: readonly string[] = ["unauthorized", "unknown_room"];

/** Keep the subscription this long after the last listener leaves. */
export const LINGER_MS = 15_000;

export class TermoplanStore {
  state: StoreState = { status: "loading" };
  readonly #connection: HassConnection;
  readonly #listeners = new Set<() => void>();
  #unsubscribe: Promise<(() => Promise<void>) | null> | null = null;
  #linger: ReturnType<typeof setTimeout> | undefined;

  constructor(connection: HassConnection) {
    this.#connection = connection;
  }

  /** Call `listener` on every change until the returned function is called. */
  subscribe(listener: () => void): () => void {
    clearTimeout(this.#linger);
    this.#listeners.add(listener);
    this.#unsubscribe ??= this.#start();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) {
        this.#linger = setTimeout(() => {
          this.#stop();
        }, LINGER_MS);
      }
    };
  }

  /** Save a room's week as an edit of revision `baseRev`. */
  async setSchedule(room: string, week: Week, baseRev: number): Promise<SaveResult> {
    try {
      const result = await this.#connection.sendMessagePromise<{ rev: number }>({
        type: "termoplan/schedule/set",
        room,
        week: dumpWeek(week),
        base_rev: baseRev,
      });
      return { ok: true, rev: result.rev };
    } catch (err) {
      const { code, message } = errorFields(err);
      return {
        ok: false,
        code: SAVE_CODES.includes(code) ? (code as SaveCode) : "connection",
        message,
      };
    }
  }

  /** Switch a room's control on or off; the room's next update carries the new state. */
  async setControl(room: string, enabled: boolean): Promise<ControlResult> {
    try {
      await this.#connection.sendMessagePromise({ type: "termoplan/control/set", room, enabled });
      return { ok: true };
    } catch (err) {
      const { code } = errorFields(err);
      return {
        ok: false,
        code: CONTROL_CODES.includes(code) ? (code as ControlCode) : "connection",
      };
    }
  }

  async #start(): Promise<(() => Promise<void>) | null> {
    try {
      return await this.#connection.subscribeMessage(
        (message) => {
          this.#receive(message);
        },
        { type: "termoplan/subscribe" },
      );
    } catch (err) {
      const { code } = errorFields(err);
      this.#set({
        status: "error",
        error: code === "unknown_command" ? "not_loaded" : "connection",
      });
      this.#unsubscribe = null;
      return null;
    }
  }

  #stop(): void {
    const pending = this.#unsubscribe;
    this.#unsubscribe = null;
    this.state = { status: "loading" };
    void pending?.then((unsubscribe) => unsubscribe?.()).catch(() => undefined);
  }

  #receive(message: unknown): void {
    const parsed = parseUpdate(message);
    if (!parsed.ok) {
      console.error("Termoplan:", parsed.error);
      this.#set({ status: "error", error: "protocol" });
      return;
    }
    const update = parsed.update;
    if (update.type === "config") {
      this.#set({ status: "ready", info: update.info, rooms: update.rooms });
    } else if (update.type === "room" && this.state.status === "ready") {
      const rooms = new Map(this.state.rooms);
      rooms.set(update.room.key, update.room);
      this.#set({ ...this.state, rooms });
    }
  }

  #set(state: StoreState): void {
    this.state = state;
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}

const stores = new WeakMap<HassConnection, TermoplanStore>();

/** The store for a connection (one per Home Assistant connection). */
export function storeFor(connection: HassConnection): TermoplanStore {
  let store = stores.get(connection);
  if (store === undefined) {
    store = new TermoplanStore(connection);
    stores.set(connection, store);
  }
  return store;
}

function errorFields(err: unknown): { code: string; message: string } {
  if (typeof err === "object" && err !== null) {
    const { code, message } = err as { code?: unknown; message?: unknown };
    return {
      code: typeof code === "string" ? code : "",
      message: typeof message === "string" ? message : "",
    };
  }
  return { code: "", message: "" };
}
