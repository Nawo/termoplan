/** The `termoplan/history` command (spec/api.md): request, validation and typed result. */

import * as v from "valibot";

import { InstantSchema } from "./api";
import type { HassConnection } from "./hass";

const Pair = v.tuple([v.number(), v.number()]);
/** A value from an instant on; `null` marks a gap (unavailable) in measurements. */
const StepSchema = v.tuple([v.number(), v.nullable(v.number())]);
const PlanSchema = v.tuple([v.number(), v.number(), v.nullable(v.number())]);

const EventSchema = v.object({
  id: v.number(),
  at: InstantSchema,
  room: v.nullable(v.string()),
  type: v.string(),
  data: v.record(v.string(), v.unknown()),
});

const RoomHistorySchema = v.object({
  measured: v.array(StepSchema),
  setpoint: v.array(StepSchema),
  heating: v.array(Pair),
  plan: v.array(PlanSchema),
  events: v.array(EventSchema),
});

const HistorySchema = v.object({
  start: v.number(),
  end: v.number(),
  now: v.number(),
  rooms: v.record(v.string(), RoomHistorySchema),
  outdoor: v.nullable(v.array(StepSchema)),
});

export type History = v.InferOutput<typeof HistorySchema>;
export type RoomHistory = v.InferOutput<typeof RoomHistorySchema>;
export type LogEvent = v.InferOutput<typeof EventSchema>;

export interface HistoryRequest {
  readonly start: number;
  readonly end: number;
  readonly rooms?: readonly string[];
  /** Points of the measured temperature per room; 0 leaves it out. */
  readonly measuredPoints?: number;
}

export type HistoryError = "recorder_unavailable" | "invalid" | "connection";

export type HistoryResult =
  | { readonly ok: true; readonly history: History }
  | { readonly ok: false; readonly error: HistoryError };

/** Ask the integration for history; every reply is validated. */
export async function fetchHistory(
  connection: HassConnection,
  request: HistoryRequest,
): Promise<HistoryResult> {
  let reply: unknown;
  try {
    reply = await connection.sendMessagePromise<unknown>({
      type: "termoplan/history",
      start: new Date(request.start).toISOString(),
      end: new Date(request.end).toISOString(),
      ...(request.rooms === undefined ? {} : { rooms: request.rooms }),
      measured_points: request.measuredPoints ?? 0,
    });
  } catch (err) {
    const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : null;
    return {
      ok: false,
      error: code === "recorder_unavailable" ? "recorder_unavailable" : "connection",
    };
  }
  const parsed = v.safeParse(HistorySchema, reply);
  if (!parsed.success) {
    console.error("Termoplan: unexpected history", v.summarize(parsed.issues));
    return { ok: false, error: "invalid" };
  }
  return { ok: true, history: parsed.output };
}
