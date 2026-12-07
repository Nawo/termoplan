import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withDay } from "../../src/core/editing";
import type { Week } from "../../src/core/schedule";
import { EditSession, SAVE_DELAY_MS, type Save } from "../../src/data/session";
import type { SaveResult } from "../../src/data/store";
import { weekOf } from "./fake-connection";

const base = weekOf(200);
const mine = withDay(base, 0, [{ minute: 0, tenths: 210 }]);
const theirs = withDay(base, 1, [{ minute: 0, tenths: 190 }]);
const theirsSameDay = withDay(base, 0, [{ minute: 0, tenths: 170 }]);

/** A save function whose replies the test releases one by one. */
function controlledSave() {
  const calls: { week: Week; baseRev: number; resolve: (r: SaveResult) => void }[] = [];
  const save: Save = (week, baseRev) =>
    new Promise((resolve) => {
      calls.push({ week, baseRev, resolve });
    });
  return { save, calls };
}

describe("EditSession", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves once after edits settle", async () => {
    const { save, calls } = controlledSave();
    const changes = vi.fn();
    const session = new EditSession({ rev: 3, week: base }, save, changes);

    session.edit(withDay(base, 0, [{ minute: 0, tenths: 205 }]));
    session.edit(mine);
    expect(session.status).toBe("pending");
    expect(session.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.baseRev).toBe(3);
    expect(session.status).toBe("saving");
    calls[0]?.resolve({ ok: true, rev: 4 });
    await vi.runAllTimersAsync();
    expect(session.status).toBe("saved");
    expect(session.dirty).toBe(false);
    expect(changes).toHaveBeenCalled();
  });

  it("saves edits made while saving afterwards", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.edit(mine);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    session.edit(theirs);
    calls[0]?.resolve({ ok: true, rev: 4 });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.status).toBe("pending");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(calls[1]).toMatchObject({ baseRev: 4, week: theirs });
  });

  it("waits for a running save before the next one", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.edit(mine);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    session.edit(theirs);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(calls).toHaveLength(1);
    calls[0]?.resolve({ ok: true, rev: 4 });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(calls).toHaveLength(2);
  });

  it("treats the announcement of its own save as an acknowledgement", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.edit(mine);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    session.serverUpdate({ rev: 4, week: mine });
    calls[0]?.resolve({ ok: true, rev: 4 });
    await vi.runAllTimersAsync();
    session.serverUpdate({ rev: 4, week: mine });
    expect(session.status).toBe("saved");
    expect(session.week).toBe(mine);
  });

  it("adopts other versions while clean", () => {
    const session = new EditSession({ rev: 3, week: base }, controlledSave().save, vi.fn());
    session.serverUpdate({ rev: 2, week: theirs });
    expect(session.week).toBe(base);
    session.serverUpdate(null);
    session.serverUpdate({ rev: 5, week: theirs });
    expect(session.week).toBe(theirs);
    expect(session.status).toBe("idle");
  });

  it("merges other changes to different days and saves the result", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.edit(mine);
    session.serverUpdate({ rev: 4, week: theirs });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[0]?.baseRev).toBe(4);
    expect(calls[0]?.week).toEqual(withDay(theirs, 0, mine[0]));
  });

  it("merging to the same week as the server needs no save", () => {
    const session = new EditSession({ rev: 3, week: base }, controlledSave().save, vi.fn());
    session.edit(mine);
    session.serverUpdate({ rev: 4, week: mine });
    expect(session.status).toBe("saved");
  });

  it("reports conflicts and resolves them either way", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.edit(mine);
    session.serverUpdate({ rev: 4, week: theirsSameDay });
    expect(session.status).toBe("conflict");
    expect(session.conflicts).toEqual([0]);
    session.edit(withDay(mine, 2, mine[0]));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(calls).toHaveLength(0);

    session.resolve("mine");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[0]?.baseRev).toBe(4);

    const other = new EditSession({ rev: 3, week: base }, save, vi.fn());
    other.edit(mine);
    other.serverUpdate({ rev: 4, week: theirsSameDay });
    other.resolve("theirs");
    expect(other.week).toBe(theirsSameDay);
    expect(other.status).toBe("saved");
    other.resolve("theirs");
  });

  it("recovers from a revision conflict reported by the save", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.edit(mine);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    calls[0]?.resolve({ ok: false, code: "revision_conflict", message: "" });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.status).toBe("pending");
    session.serverUpdate({ rev: 4, week: theirs });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[1]).toMatchObject({ baseRev: 4, week: withDay(theirs, 0, mine[0]) });
  });

  it("merges a version announced during a failed save at once", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.edit(mine);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    session.serverUpdate({ rev: 4, week: theirs });
    calls[0]?.resolve({ ok: false, code: "revision_conflict", message: "" });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[1]?.baseRev).toBe(4);
  });

  it("shows errors and retries", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.retry();
    session.edit(mine);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    calls[0]?.resolve({ ok: false, code: "connection", message: "" });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.status).toBe("error");
    expect(session.errorCode).toBe("connection");
    session.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
  });

  it("creates the first plan of a room", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession(null, save, vi.fn());
    expect(session.week).toBeNull();
    expect(session.dirty).toBe(false);
    session.edit(base);
    session.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[0]?.baseRev).toBe(0);
  });

  it("shows a plan created elsewhere", () => {
    const session = new EditSession(null, controlledSave().save, vi.fn());
    session.serverUpdate({ rev: 1, week: mine });
    expect(session.week).toBe(mine);
  });

  it("a plan created elsewhere meanwhile conflicts where it differs", () => {
    const session = new EditSession(null, controlledSave().save, vi.fn());
    session.edit(base);
    session.serverUpdate({ rev: 1, week: mine });
    expect(session.conflicts).toEqual([0]);
  });

  it("saves pending changes on flush and dispose, not when idle", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.flush();
    session.dispose();
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(calls).toHaveLength(0);
    session.edit(mine);
    session.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
  });

  it("a scheduled save with nothing to send just reports saved", async () => {
    const { save, calls } = controlledSave();
    const session = new EditSession({ rev: 3, week: base }, save, vi.fn());
    session.edit(mine);
    session.edit(base);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(calls).toHaveLength(0);
    expect(session.status).toBe("saved");
  });
});
