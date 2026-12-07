import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseUpdate } from "../../src/data/api";
import { uses12HourClock } from "../../src/data/hass";
import { LINGER_MS, storeFor, TermoplanStore } from "../../src/data/store";
import { FakeConnection, haError, INFO, roomMessage, weekOf } from "./fake-connection";

const config = (rooms: unknown[] = [roomMessage("salon", 3)]) => ({
  type: "config",
  info: INFO,
  rooms: Object.fromEntries(rooms.map((r) => [(r as { key: string }).key, r])),
});

describe("parseUpdate", () => {
  it("converts a full state", () => {
    const room = {
      ...roomMessage("salon", 3),
      next: { at: "2027-01-04T05:00:00+00:00", tenths: 210 },
      override: { since: "2027-01-04T04:10:00+00:00", entity_id: "climate.salon", tenths: 230 },
    };
    const parsed = parseUpdate(config([room]));
    const salon =
      parsed.ok && parsed.update.type === "config" ? parsed.update.rooms.get("salon") : undefined;
    expect(salon?.schedule).toEqual({ rev: 3, week: weekOf(200) });
    expect(salon?.next).toEqual({ at: Date.UTC(2027, 0, 4, 5), tenths: 210 });
    expect(salon?.override).toEqual({
      since: Date.UTC(2027, 0, 4, 4, 10),
      entityId: "climate.salon",
      tenths: 230,
    });
  });

  it("converts room updates and events", () => {
    expect(parseUpdate({ type: "room", room: roomMessage("salon", null, null) })).toEqual({
      ok: true,
      update: {
        type: "room",
        room: {
          key: "salon",
          schedule: null,
          planned: null,
          next: null,
          control: false,
          override: null,
        },
      },
    });
    expect(parseUpdate({ type: "event", event: { id: 1 } })).toEqual({
      ok: true,
      update: { type: "event" },
    });
  });

  it.each([
    ["unknown type", { type: "nope" }],
    ["missing info", { type: "config", rooms: {} }],
    [
      "bad instant",
      { type: "room", room: { ...roomMessage("salon", 1), next: { at: "soon", tenths: 1 } } },
    ],
    [
      "invalid week",
      {
        type: "room",
        room: { ...roomMessage("salon", 1), schedule: { rev: 1, week: { mon: [] } } },
      },
    ],
    [
      "invalid week in a full state",
      config([{ ...roomMessage("salon", 1), schedule: { rev: 1, week: [] } }]),
    ],
  ])("rejects %s", (_name, message) => {
    expect(parseUpdate(message).ok).toBe(false);
  });
});

describe("TermoplanStore", () => {
  let connection: FakeConnection;
  let store: TermoplanStore;

  beforeEach(() => {
    vi.useFakeTimers();
    connection = new FakeConnection();
    store = new TermoplanStore(connection);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("subscribes once for all listeners and applies updates", async () => {
    const first = vi.fn();
    const second = vi.fn();
    store.subscribe(first);
    store.subscribe(second);
    vi.runAllTicks();
    await Promise.resolve();

    connection.push?.(config());
    connection.push?.({ type: "room", room: roomMessage("salon", 4, weekOf(210)) });
    connection.push?.({ type: "event", event: {} });

    expect(connection.subscriptions).toBe(1);
    // Log events do not concern the editor, so they cause no re-render.
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);
    expect(store.state.status === "ready" && store.state.rooms.get("salon")?.schedule?.rev).toBe(4);
  });

  it("ignores room updates before the first full state", async () => {
    store.subscribe(vi.fn());
    await Promise.resolve();
    connection.push?.({ type: "room", room: roomMessage("salon", 4) });
    expect(store.state.status).toBe("loading");
  });

  it("reports a malformed message", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    store.subscribe(vi.fn());
    await Promise.resolve();
    connection.push?.({ type: "config" });
    expect(store.state).toEqual({ status: "error", error: "protocol" });
    expect(error).toHaveBeenCalled();
  });

  it("does not hide unexpected exceptions", async () => {
    store.subscribe(() => {
      throw new TypeError("listener bug");
    });
    await Promise.resolve();
    expect(() => connection.push?.(config())).toThrow("listener bug");
  });

  it.each([
    [{ code: "unknown_command" }, "not_loaded"],
    [{ code: "timeout" }, "connection"],
    ["boom", "connection"],
  ])("maps subscription failure %j to %s", async (failure, error) => {
    connection.subscribeError = failure;
    store.subscribe(vi.fn());
    await vi.runAllTimersAsync();
    expect(store.state).toEqual({ status: "error", error });
    store.subscribe(vi.fn());
    expect(connection.subscriptions).toBe(2);
  });

  it("keeps the subscription for a while after the last listener", async () => {
    const leave = store.subscribe(vi.fn());
    const leaveToo = store.subscribe(vi.fn());
    await Promise.resolve();
    connection.push?.(config());
    leave();
    await vi.advanceTimersByTimeAsync(LINGER_MS);
    expect(connection.unsubscribed).toBe(0);
    leaveToo();
    await vi.advanceTimersByTimeAsync(LINGER_MS - 1);
    store.subscribe(vi.fn())();
    await vi.advanceTimersByTimeAsync(LINGER_MS - 1);
    expect(connection.unsubscribed).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(connection.unsubscribed).toBe(1);
    expect(store.state.status).toBe("loading");

    store.subscribe(vi.fn());
    expect(connection.subscriptions).toBe(2);
  });

  it("saves and maps errors", async () => {
    await expect(store.setSchedule("salon", weekOf(200), 3)).resolves.toEqual({ ok: true, rev: 1 });
    expect(connection.sent[0]).toMatchObject({
      type: "termoplan/schedule/set",
      room: "salon",
      base_rev: 3,
    });

    connection.reply = () => haError("revision_conflict", "Current revision is 4");
    await expect(store.setSchedule("salon", weekOf(200), 3)).resolves.toEqual({
      ok: false,
      code: "revision_conflict",
      message: "Current revision is 4",
    });
    connection.reply = () => haError("weird", 5);
    await expect(store.setSchedule("salon", weekOf(200), 3)).resolves.toEqual({
      ok: false,
      code: "connection",
      message: "",
    });
    connection.reply = () => Promise.reject(new Error("socket closed"));
    await expect(store.setSchedule("salon", weekOf(200), 3)).resolves.toMatchObject({
      ok: false,
      code: "connection",
    });
    connection.reply = () => haError(null);
    await expect(store.setSchedule("salon", weekOf(200), 3)).resolves.toMatchObject({
      code: "connection",
    });
  });

  it("closes a subscription confirmed after the last card left", async () => {
    let confirm: (unsubscribe: () => Promise<void>) => void = () => undefined;
    connection.subscribeMessage = () =>
      new Promise((resolve) => {
        confirm = resolve;
      });
    const closed = vi.fn(() => Promise.resolve());
    store.subscribe(vi.fn())();
    await vi.advanceTimersByTimeAsync(LINGER_MS);
    confirm(closed);
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toHaveBeenCalledOnce();
  });

  it("stops quietly after a failed subscription or a failed close", async () => {
    connection.subscribeError = { code: "timeout" };
    store.subscribe(vi.fn())();
    await vi.advanceTimersByTimeAsync(LINGER_MS);
    expect(store.state.status).toBe("loading");

    const other = new TermoplanStore(connection);
    connection.subscribeError = null;
    connection.subscribeMessage = () =>
      Promise.resolve(() => Promise.reject(new Error("socket closed")));
    other.subscribe(vi.fn())();
    await vi.advanceTimersByTimeAsync(LINGER_MS);
    expect(other.state.status).toBe("loading");
  });

  it("is shared per connection", () => {
    expect(storeFor(connection)).toBe(storeFor(connection));
    expect(storeFor(new FakeConnection())).not.toBe(storeFor(connection));
  });
});

describe("uses12HourClock", () => {
  it("follows the explicit setting, the language or the system", () => {
    expect(uses12HourClock({ language: "pl", time_format: "12" })).toBe(true);
    expect(uses12HourClock({ language: "en-US", time_format: "24" })).toBe(false);
    expect(uses12HourClock({ language: "en-US", time_format: "language" })).toBe(true);
    expect(uses12HourClock({ language: "pl" })).toBe(false);
    expect(typeof uses12HourClock({ language: "pl", time_format: "system" })).toBe("boolean");
  });
});
