import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchHistory } from "../../src/data/history";
import { FakeConnection, haError } from "./fake-connection";

const ROOM = {
  measured: [[1, 200]],
  setpoint: [[0, null]],
  heating: [[0, 5]],
  plan: [[0, 10, 210]],
  events: [
    {
      id: 3,
      at: "2027-01-04T05:00:00+00:00",
      room: "salon",
      type: "manual_change",
      data: { new: 215 },
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchHistory", () => {
  it("sends the range and validates the reply", async () => {
    const connection = new FakeConnection();
    connection.reply = () =>
      Promise.resolve({ start: 0, end: 10, now: 5, rooms: { salon: ROOM }, outdoor: null });

    const result = await fetchHistory(connection, {
      start: 0,
      end: Date.UTC(2027, 0, 4),
      rooms: ["salon"],
      measuredPoints: 300,
    });

    expect(connection.sent[0]).toEqual({
      type: "termoplan/history",
      start: "1970-01-01T00:00:00.000Z",
      end: "2027-01-04T00:00:00.000Z",
      rooms: ["salon"],
      measured_points: 300,
    });
    expect(result.ok && result.history.rooms["salon"]?.events[0]?.at).toBe(Date.UTC(2027, 0, 4, 5));
  });

  it("asks for all rooms without measurements by default", async () => {
    const connection = new FakeConnection();
    connection.reply = () =>
      Promise.resolve({ start: 0, end: 10, now: 5, rooms: {}, outdoor: [[1, -20]] });
    await fetchHistory(connection, { start: 0, end: 10 });
    expect(connection.sent[0]).not.toHaveProperty("rooms");
    expect(connection.sent[0]?.["measured_points"]).toBe(0);
  });

  it.each([
    [() => haError("recorder_unavailable", ""), "recorder_unavailable"],
    [() => haError("timeout", ""), "connection"],
    [() => haError(null), "connection"],
    [() => Promise.resolve({ start: "x" }), "invalid"],
  ])("reports failures (%#)", async (reply, error) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const connection = new FakeConnection();
    connection.reply = reply;
    expect(await fetchHistory(connection, { start: 0, end: 10 })).toEqual({ ok: false, error });
  });
});
