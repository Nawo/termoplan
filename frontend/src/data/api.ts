/**
 * The integration's WebSocket API (spec/api.md): message schemas and their conversion to the
 * types the cards use. Every message from the server is validated; a malformed one is reported
 * instead of rendering half a plan.
 */

import * as v from "valibot";

import { parseWeek, type Week } from "../core/schedule";

const RoomInfoSchema = v.object({
  key: v.string(),
  name: v.string(),
  color: v.nullable(v.string()),
  climate: v.array(v.string()),
  temperature: v.nullable(v.string()),
  heating: v.nullable(v.string()),
});

const InfoSchema = v.object({
  api_version: v.number(),
  version: v.string(),
  observation_only: v.boolean(),
  edit_permission: v.picklist(["all_users", "admins"]),
  can_edit: v.boolean(),
  /** Rooms whose control the user may switch; absent before 1.1.0 (no switch in the cards). */
  can_control: v.optional(v.array(v.string())),
  time_zone: v.string(),
  outdoor_temperature: v.nullable(v.string()),
  rooms: v.array(RoomInfoSchema),
});

export const InstantSchema = v.pipe(
  v.string(),
  v.transform((text) => Date.parse(text)),
  v.check((at) => Number.isFinite(at), "invalid instant"),
);

const RoomStateSchema = v.object({
  key: v.string(),
  schedule: v.nullable(v.object({ rev: v.pipe(v.number(), v.integer()), week: v.unknown() })),
  planned: v.nullable(v.number()),
  next: v.nullable(v.object({ at: InstantSchema, tenths: v.number() })),
  control: v.boolean(),
  override: v.nullable(
    v.object({ since: InstantSchema, entity_id: v.string(), tenths: v.number() }),
  ),
});

const MessageSchema = v.variant("type", [
  v.object({
    type: v.literal("config"),
    info: InfoSchema,
    rooms: v.record(v.string(), RoomStateSchema),
  }),
  v.object({ type: v.literal("room"), room: RoomStateSchema }),
  v.object({ type: v.literal("event"), event: v.unknown() }),
]);

export type Info = v.InferOutput<typeof InfoSchema>;
export type RoomInfo = v.InferOutput<typeof RoomInfoSchema>;

export interface ServerSchedule {
  readonly rev: number;
  readonly week: Week;
}

export interface RoomData {
  readonly key: string;
  readonly schedule: ServerSchedule | null;
  readonly planned: number | null;
  readonly next: { readonly at: number; readonly tenths: number } | null;
  readonly control: boolean;
  readonly override: {
    readonly since: number;
    readonly entityId: string;
    readonly tenths: number;
  } | null;
}

export type Update =
  | { readonly type: "config"; readonly info: Info; readonly rooms: ReadonlyMap<string, RoomData> }
  | { readonly type: "room"; readonly room: RoomData }
  | { readonly type: "event" };

export type ParseResult =
  { readonly ok: true; readonly update: Update } | { readonly ok: false; readonly error: string };

/** Validate a subscription message; anything unexpected is an error, never half a state. */
export function parseUpdate(message: unknown): ParseResult {
  const result = v.safeParse(MessageSchema, message);
  if (!result.success) {
    return { ok: false, error: `unexpected message: ${v.summarize(result.issues)}` };
  }
  const data = result.output;
  switch (data.type) {
    case "config": {
      const rooms = new Map<string, RoomData>();
      for (const raw of Object.values(data.rooms)) {
        const room = toRoom(raw);
        if (typeof room === "string") {
          return { ok: false, error: room };
        }
        rooms.set(room.key, room);
      }
      return { ok: true, update: { type: "config", info: data.info, rooms } };
    }
    case "room": {
      const room = toRoom(data.room);
      return typeof room === "string"
        ? { ok: false, error: room }
        : { ok: true, update: { type: "room", room } };
    }
    case "event":
      return { ok: true, update: { type: "event" } };
  }
}

/** The room, or a description of what is wrong with it. */
function toRoom(room: v.InferOutput<typeof RoomStateSchema>): RoomData | string {
  let schedule: ServerSchedule | null = null;
  if (room.schedule !== null) {
    const parsed = parseWeek(room.schedule.week);
    if (!parsed.ok) {
      return `invalid schedule of ${room.key}: ${parsed.error.code} at ${parsed.error.path}`;
    }
    schedule = { rev: room.schedule.rev, week: parsed.week };
  }
  return {
    key: room.key,
    schedule,
    planned: room.planned,
    next: room.next,
    control: room.control,
    override:
      room.override === null
        ? null
        : {
            since: room.override.since,
            entityId: room.override.entity_id,
            tenths: room.override.tenths,
          },
  };
}
