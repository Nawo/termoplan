/** A day of fake room history, relative to the start of the requested range. */

export const M = 60_000;
export const H = 60 * M;

export function roomHistory(start: number, end: number): Record<string, unknown> {
  return {
    measured: [
      [start, 180],
      [start + 6 * H, 200],
      [start + 8 * H, null],
      [start + 9 * H, 205],
    ],
    setpoint: [
      [start, 180],
      [start + 6 * H, 210],
      [start + 7 * H, 230],
      [start + 8 * H, 210],
    ],
    heating: [
      [start + 6 * H, start + 7 * H],
      [start + 8 * H + 30 * M, start + 9 * H],
    ],
    plan: [
      [start, start + 6 * H, 180],
      [start + 6 * H, start + 22 * H, 210],
      [start + 22 * H, end, 180],
    ],
    events: [
      {
        id: 7,
        at: new Date(start + 7 * H).toISOString(),
        room: "salon",
        type: "manual_change",
        data: { entity_id: "climate.salon", old: 210, new: 230, user_id: null },
      },
      {
        id: 8,
        at: new Date(start + 8 * H).toISOString(),
        room: "salon",
        type: "override_ended",
        data: { reason: "back_to_plan" },
      },
      {
        id: 9,
        at: new Date(start + 9 * H).toISOString(),
        room: "salon",
        type: "command",
        data: { entity_id: "climate.salon", tenths: 210, hvac_mode: null, previous: 230 },
      },
      {
        id: 10,
        at: new Date(start + 9 * H + 30 * M).toISOString(),
        room: "salon",
        type: "command",
        data: { entity_id: "climate.salon", tenths: 210, hvac_mode: "heat", previous: 210 },
      },
      {
        id: 11,
        at: new Date(start + 10 * H).toISOString(),
        room: "salon",
        type: "command_failed",
        data: { entity_id: "climate.salon", tenths: 180, reason: "failed", error: null },
      },
      {
        id: 12,
        at: new Date(start + 11 * H).toISOString(),
        room: "salon",
        type: "command_failed",
        data: { entity_id: "climate.salon", tenths: 180, reason: "limited", error: null },
      },
      {
        id: 13,
        at: new Date(start + 12 * H).toISOString(),
        room: "salon",
        type: "override_ended",
        data: { reason: "resumed" },
      },
    ],
  };
}
