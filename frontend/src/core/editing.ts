/**
 * Edits of one day's points, as pure functions. Each returns a new day and the index of the point
 * the user is working on afterwards, so the selection follows a point when the day is re-sorted.
 *
 * Invariant kept by every function: the point at 00:00 stays first and is never removed, moved
 * in time or duplicated, so the result is again a valid day.
 */

import {
  type Day,
  MAX_POINTS_PER_DAY,
  MINUTES_PER_DAY,
  type Point,
  type Week,
  type Weekday,
} from "./schedule";

/** Limits of an edit: device range (tenths) and the editor's snapping. */
export interface Limits {
  readonly minTenths: number;
  readonly maxTenths: number;
  readonly snapMinutes: number;
  readonly stepTenths: number;
}

export interface Edit {
  readonly day: Day;
  /** Index of the edited (or newly selected) point in `day`. */
  readonly index: number;
}

export type EditRefusal =
  "first_point" | "midnight" | "duplicate" | "occupied" | "full" | "no_room";

export type EditResult =
  { readonly ok: true; readonly edit: Edit } | { readonly ok: false; readonly reason: EditRefusal };

/** Round a minute to the editor grid. */
export function snapMinute(minute: number, snap: number): number {
  return Math.round(minute / snap) * snap;
}

/** Round a value to the step and keep it within the limits. */
export function snapTenths(tenths: number, limits: Limits): number {
  const snapped = Math.round(tenths / limits.stepTenths) * limits.stepTenths;
  return clamp(snapped, limits.minTenths, limits.maxTenths);
}

/**
 * Move a point while dragging or with the arrow keys. The first point stays at 00:00; the others
 * snap to the grid and keep one grid step from their neighbours, so points never swap places.
 */
export function movePoint(
  day: Day,
  index: number,
  minute: number,
  tenths: number,
  limits: Limits,
): Edit {
  const value = snapTenths(tenths, limits);
  if (index === 0) {
    return { day: replaceAt(day, 0, { minute: 0, tenths: value }), index };
  }
  const current = pointAt(day, index);
  const low = pointAt(day, index - 1).minute + limits.snapMinutes;
  const high = (day[index + 1]?.minute ?? MINUTES_PER_DAY) - limits.snapMinutes;
  const moved =
    low > high ? current.minute : clamp(snapMinute(minute, limits.snapMinutes), low, high);
  return { day: replaceAt(day, index, { minute: moved, tenths: value }), index };
}

/** Set a point's value as typed (snapped to the step and the limits). */
export function setTenths(day: Day, index: number, tenths: number, limits: Limits): Edit {
  const { minute } = pointAt(day, index);
  return { day: replaceAt(day, index, { minute, tenths: snapTenths(tenths, limits) }), index };
}

/** Raise or lower a point's value by whole steps. */
export function nudgeTenths(day: Day, index: number, steps: number, limits: Limits): Edit {
  return setTenths(day, index, pointAt(day, index).tenths + steps * limits.stepTenths, limits);
}

/** Set a point's time to an exact minute typed in the list; the day is re-sorted. */
export function setMinute(day: Day, index: number, minute: number): EditResult {
  if (index === 0) {
    return { ok: false, reason: "first_point" };
  }
  if (minute === 0) {
    return { ok: false, reason: "midnight" };
  }
  if (day.some((p, i) => i !== index && p.minute === minute)) {
    return { ok: false, reason: "duplicate" };
  }
  const moved = { minute, tenths: pointAt(day, index).tenths };
  return withSorted(day[0], [...day.slice(1).filter((_, i) => i + 1 !== index), moved], moved);
}

/** Add a point on the grid, for example where the user double-clicked. */
export function addPoint(day: Day, minute: number, tenths: number, limits: Limits): EditResult {
  if (day.length >= MAX_POINTS_PER_DAY) {
    return { ok: false, reason: "full" };
  }
  const snap = limits.snapMinutes;
  const at = clamp(snapMinute(minute, snap), snap, MINUTES_PER_DAY - snap);
  if (day.some((p) => Math.abs(p.minute - at) < snap)) {
    return { ok: false, reason: "occupied" };
  }
  const added = { minute: at, tenths: snapTenths(tenths, limits) };
  return withSorted(day[0], [...day.slice(1), added], added);
}

/** Add a point in the middle of the longest interval, with the value in force there. */
export function addPointInLargestGap(day: Day, limits: Limits): EditResult {
  let best = { start: 0, length: 0, tenths: day[0].tenths };
  day.forEach((point, i) => {
    const length = (day[i + 1]?.minute ?? MINUTES_PER_DAY) - point.minute;
    if (length > best.length) {
      best = { start: point.minute, length, tenths: point.tenths };
    }
  });
  if (best.length < 2 * limits.snapMinutes) {
    return { ok: false, reason: "no_room" };
  }
  const middle = best.start + snapMinute(best.length / 2, limits.snapMinutes);
  return addPoint(day, middle, best.tenths, limits);
}

/** Remove a point; the first one cannot be removed. The selection moves to the neighbour. */
export function removePoint(day: Day, index: number): EditResult {
  if (index === 0) {
    return { ok: false, reason: "first_point" };
  }
  pointAt(day, index);
  const rest = day.slice(1).filter((_, i) => i + 1 !== index);
  return { ok: true, edit: { day: [day[0], ...rest], index: Math.min(index, rest.length) } };
}

/** Replace one day of a week. */
export function withDay(week: Week, weekday: Weekday, day: Day): Week {
  return mapWeek(week, (current, d) => (d === weekday ? day : current));
}

/** Copy one day's plan onto other days. */
export function copyDay(week: Week, from: Weekday, to: readonly Weekday[]): Week {
  return mapWeek(week, (current, d) => (to.includes(d) ? week[from] : current));
}

/** Build a week by transforming each day. */
export function mapWeek(week: Week, transform: (day: Day, weekday: Weekday) => Day): Week {
  return [
    transform(week[0], 0),
    transform(week[1], 1),
    transform(week[2], 2),
    transform(week[3], 3),
    transform(week[4], 4),
    transform(week[5], 5),
    transform(week[6], 6),
  ];
}

function pointAt(day: Day, index: number): Point {
  const point = day[index];
  if (point === undefined) {
    throw new RangeError(`no point ${String(index)} in a day of ${String(day.length)}`);
  }
  return point;
}

function replaceAt(day: Day, index: number, point: Point): Day {
  if (index === 0) {
    return [point, ...day.slice(1)];
  }
  return [day[0], ...day.slice(1).map((p, i) => (i + 1 === index ? point : p))];
}

/** Rebuild a day from its midnight point and the others, and locate `target` in it. */
function withSorted(midnight: Point, others: readonly Point[], target: Point): EditResult {
  const day: Day = [midnight, ...[...others].sort((a, b) => a.minute - b.minute)];
  return { ok: true, edit: { day, index: day.indexOf(target) } };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}
