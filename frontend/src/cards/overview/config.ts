/** Configuration of the overview card (YAML or the visual editor). */

import * as v from "valibot";

export const OVERVIEW_TYPE = "termoplan-overview-card";

const RoomKeys = v.pipe(v.array(v.pipe(v.string(), v.nonEmpty())), v.nonEmpty());

// Unknown keys are dropped, so options of earlier versions ("default_view", "history_range",
// "house_chart"; ADR 0008) do not break a dashboard.
const ConfigSchema = v.object({
  type: v.string(),
  title: v.optional(v.string()),
  /** Rooms with a chip, in this order (default: all). */
  rooms: v.optional(RoomKeys),
  /** Rooms drawn on the chart when the card opens (default: all with a chip). */
  chart_rooms: v.optional(RoomKeys),
  /** The day's numbers and its events under the chart. */
  show_stats: v.optional(v.boolean(), true),
  show_events: v.optional(v.boolean(), true),
});

export type OverviewConfig = v.InferOutput<typeof ConfigSchema>;

/** Validate a card configuration; throws an `Error` Home Assistant shows on the dashboard. */
export function parseOverviewConfig(raw: unknown): OverviewConfig {
  const result = v.safeParse(ConfigSchema, raw);
  if (!result.success) {
    throw new Error(`Invalid Termoplan card configuration: ${v.summarize(result.issues)}`);
  }
  return result.output;
}
