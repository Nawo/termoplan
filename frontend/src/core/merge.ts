/**
 * Reconciling two edits of the same week, day by day (three-way merge).
 *
 * When a save fails because someone else saved first, the editor merges: days only the other side
 * changed take their version, days only this side changed keep ours, and days both sides changed
 * differently are conflicts the user resolves.
 */

import { mapWeek } from "./editing";
import type { Day, Week, Weekday } from "./schedule";

export interface MergeResult {
  /** The merged week; conflicting days hold this side's version. */
  readonly week: Week;
  readonly conflicts: readonly Weekday[];
}

/** Whether two days have the same points. */
export function sameDay(a: Day, b: Day): boolean {
  return (
    a.length === b.length &&
    a.every((p, i) => p.minute === b[i]?.minute && p.tenths === b[i].tenths)
  );
}

/** Whether two weeks have the same points on every day. */
export function sameWeek(a: Week, b: Week): boolean {
  return a.every((day, i) => sameDay(day, b[i as Weekday]));
}

/**
 * Merge `mine` and `theirs`, both derived from `base`. Without a base (the room had no plan when
 * editing started) every day where the two differ is a conflict.
 */
export function mergeWeeks(base: Week | null, mine: Week, theirs: Week): MergeResult {
  const conflicts: Weekday[] = [];
  const week = mapWeek(mine, (day, weekday) => {
    const other = theirs[weekday];
    if (sameDay(day, other)) {
      return day;
    }
    if (base !== null && sameDay(day, base[weekday])) {
      return other;
    }
    if (base !== null && sameDay(other, base[weekday])) {
      return day;
    }
    conflicts.push(weekday);
    return day;
  });
  return { week, conflicts };
}
