/** The plan as a function of time: value now, next change, segments (spec/schedule.md). */

import type { Week } from "./schedule";
import {
  type LocalDate,
  type Zone,
  addDays,
  localDateOf,
  localToUtc,
  requireInstant,
  weekdayOf,
} from "./zoned";

// Any real change of a weekly plan happens within seven days. Scanning ten local days from the
// current one covers that, and the last day is only read to close the group before it.
const SCAN_DAYS = 10;

/** At instant `at` (epoch ms) the planned value becomes `tenths`. */
export interface Transition {
  readonly at: number;
  readonly tenths: number;
}

/** The planned value is `tenths` on the half-open interval `[start, end)`. */
export interface Segment {
  readonly start: number;
  readonly end: number;
  readonly tenths: number;
}

/** The setpoint the plan prescribes at instant `at`. */
export function plannedValue(week: Week, at: number, tz: Zone): number {
  const today = localDateOf(at, tz);
  // Midnight of the local day of `at` is never after `at`, so `value` is always overwritten by
  // the first transition; it starts with the same value.
  let value = week[weekdayOf(today)][0].tenths;
  for (const transition of transitions(week, tz, today, 2)) {
    if (transition.at > at) {
      break;
    }
    value = transition.tenths;
  }
  return value;
}

/** The first real change of the planned value strictly after `at`, or `null` if there is none. */
export function nextTransition(week: Week, at: number, tz: Zone): Transition | null {
  const current = plannedValue(week, at, tz);
  let pending: Transition | null = null;
  for (const transition of transitions(week, tz, localDateOf(at, tz), SCAN_DAYS)) {
    // Transitions sharing an instant (points inside a spring gap) form one group whose value is
    // the last one; a group is complete once a later instant appears.
    if (
      pending !== null &&
      transition.at !== pending.at &&
      pending.at > at &&
      pending.tenths !== current
    ) {
      return pending;
    }
    pending = transition;
  }
  return null;
}

/** Cover `[start, end)` with segments of constant planned value. */
export function planSegments(week: Week, start: number, end: number, tz: Zone): Segment[] {
  requireInstant(start);
  requireInstant(end);
  const segments: Segment[] = [];
  if (end <= start) {
    return segments;
  }
  let cursor = start;
  let value = plannedValue(week, cursor, tz);
  let change = nextTransition(week, cursor, tz);
  while (change !== null && change.at < end) {
    segments.push({ start: cursor, end: change.at, tenths: value });
    cursor = change.at;
    value = change.tenths;
    change = nextTransition(week, cursor, tz);
  }
  segments.push({ start: cursor, end, tenths: value });
  return segments;
}

/** Transitions of consecutive local days, in instant order. */
function* transitions(
  week: Week,
  tz: Zone,
  firstDay: LocalDate,
  days: number,
): Generator<Transition, void, undefined> {
  for (let offset = 0; offset < days; offset++) {
    const day = addDays(firstDay, offset);
    for (const point of week[weekdayOf(day)]) {
      yield { at: localToUtc(day, point.minute, tz), tenths: point.tenths };
    }
  }
}
