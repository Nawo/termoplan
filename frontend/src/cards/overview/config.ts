/** Configuration of the overview card (YAML or the visual editor). */

import * as v from "valibot";

export const OVERVIEW_TYPE = "termoplan-overview-card";
export const RANGES = ["24h", "3d", "7d"] as const;
export type Range = (typeof RANGES)[number];

const ConfigSchema = v.object({
  type: v.string(),
  title: v.optional(v.string()),
  rooms: v.optional(v.pipe(v.array(v.pipe(v.string(), v.nonEmpty())), v.nonEmpty())),
  default_view: v.optional(v.picklist(["house", "rooms"]), "house"),
  house_chart: v.optional(v.picklist(["lines", "heatmap"]), "lines"),
  history_range: v.optional(v.picklist(RANGES), "24h"),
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

/** Length of a history range in milliseconds and the hours between its time ticks. */
export const RANGE_SPANS: Readonly<Record<Range, { ms: number; tickHours: number }>> = {
  "24h": { ms: 24 * 3_600_000, tickHours: 3 },
  "3d": { ms: 72 * 3_600_000, tickHours: 12 },
  "7d": { ms: 168 * 3_600_000, tickHours: 24 },
};
