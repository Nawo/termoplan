/** Configuration of the schedule card (YAML or the visual editor). */

import * as v from "valibot";

export const CARD_TYPE = "termoplan-schedule-card";
export const SNAP_CHOICES = [1, 5, 10, 15, 30] as const;
export const STEP_CHOICES = [0.1, 0.5, 1] as const;

const ConfigSchema = v.object({
  type: v.string(),
  title: v.optional(v.string()),
  rooms: v.optional(v.pipe(v.array(v.pipe(v.string(), v.nonEmpty())), v.nonEmpty())),
  default_room: v.optional(v.pipe(v.string(), v.nonEmpty())),
  snap_minutes: v.optional(v.picklist(SNAP_CHOICES), 5),
  temp_step: v.optional(v.picklist(STEP_CHOICES), 0.5),
});

export type ScheduleCardConfig = v.InferOutput<typeof ConfigSchema>;

/** Validate a card configuration; throws an `Error` Home Assistant shows on the dashboard. */
export function parseConfig(raw: unknown): ScheduleCardConfig {
  const result = v.safeParse(ConfigSchema, raw);
  if (!result.success) {
    throw new Error(`Invalid Termoplan card configuration: ${v.summarize(result.issues)}`);
  }
  return result.output;
}
