/** Helpers shared by the history charts: tick labels and tooltip placement. */

import { formatMinute } from "../core/format";
import type { Tick } from "../core/history";
import { weekdayOf } from "../core/zoned";
import type { Strings } from "../i18n";

/** "06:00", or the date at midnight ("pn 4.01"); a bare hour when ticks are crowded. */
export function tickLabel(
  tick: Tick,
  strings: Strings,
  locale: string,
  hour12: boolean,
  crowded: boolean,
): string {
  if (tick.midnight && !crowded) {
    return dateLabel(tick.date, strings);
  }
  return crowded ? String(tick.minute / 60) : formatMinute(tick.minute, locale, hour12);
}

/** "pn 4.01" */
export function dateLabel(
  date: { year: number; month: number; day: number },
  strings: Strings,
): string {
  const weekday = (strings.days.short[weekdayOf(date)] ?? "").toLowerCase();
  return `${weekday} ${String(date.day)}.${String(date.month).padStart(2, "0")}`;
}

/** Left offset of a tooltip next to `x` (px) inside a container `width` px wide. */
export function tooltipLeft(x: number, tooltipWidth: number, width: number): number {
  let left = x + 14;
  if (left + tooltipWidth > width) {
    left = x - 14 - tooltipWidth;
  }
  return Math.max(0, left);
}
