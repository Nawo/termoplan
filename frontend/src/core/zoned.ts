/**
 * Mapping between local wall-clock time and UTC instants (spec/schedule.md).
 *
 * Instants are epoch milliseconds. A wall time is represented as the epoch milliseconds the same
 * calendar fields would have in UTC ("wall milliseconds"), which makes wall times comparable.
 */

import { MINUTES_PER_DAY, type Weekday } from "./schedule";

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;

export interface LocalDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** An IANA time zone. Create with `zone()`; construction validates the name. */
export class Zone {
  readonly #format: Intl.DateTimeFormat;

  constructor(readonly name: string) {
    // en-US with an explicit calendar, digits and 24-hour cycle gives plain numeric parts.
    this.#format = new Intl.DateTimeFormat("en-US", {
      timeZone: name,
      calendar: "gregory",
      numberingSystem: "latn",
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  }

  /** The wall clock at instant `at`, as wall milliseconds. */
  wallMs(at: number): number {
    const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
    for (const part of this.#format.formatToParts(at)) {
      parts[part.type] = Number(part.value);
    }
    const millisecond = ((at % SECOND_MS) + SECOND_MS) % SECOND_MS;
    return (
      Date.UTC(
        required(parts.year),
        required(parts.month) - 1,
        required(parts.day),
        required(parts.hour),
        required(parts.minute),
        required(parts.second),
      ) + millisecond
    );
  }

  /** The UTC offset at instant `at`, in milliseconds. */
  offsetMs(at: number): number {
    return this.wallMs(at) - at;
  }
}

const zones = new Map<string, Zone>();

/** Return the (cached) zone for an IANA name. Throws `RangeError` for unknown names. */
export function zone(name: string): Zone {
  let found = zones.get(name);
  if (found === undefined) {
    found = new Zone(name);
    zones.set(name, found);
  }
  return found;
}

/** Reject values that are not finite instants. */
export function requireInstant(at: number): void {
  if (!Number.isFinite(at)) {
    throw new RangeError(`expected a finite instant in epoch milliseconds, got ${String(at)}`);
  }
}

/** The local calendar date shown in `tz` at instant `at`. */
export function localDateOf(at: number, tz: Zone): LocalDate {
  requireInstant(at);
  return fromWallMs(tz.wallMs(at));
}

/** The date `days` after `date`. */
export function addDays(date: LocalDate, days: number): LocalDate {
  return fromWallMs(Date.UTC(date.year, date.month - 1, date.day + days));
}

/** The weekday of a date, 0 = Monday. */
export function weekdayOf(date: LocalDate): Weekday {
  return ((new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() + 6) % 7) as Weekday;
}

/**
 * The earliest instant whose wall time in `tz` is at or after `date` + `minute`. A wall time
 * that occurs twice maps to its first occurrence; one that does not exist to the end of the gap.
 * Throws `RangeError` when `minute` is not an integer in 0–1439.
 */
export function localToUtc(date: LocalDate, minute: number, tz: Zone): number {
  if (!Number.isInteger(minute) || minute < 0 || minute >= MINUTES_PER_DAY) {
    throw new RangeError(`minute must be an integer in 0..${String(MINUTES_PER_DAY - 1)}`);
  }
  const wall = Date.UTC(date.year, date.month - 1, date.day) + minute * MINUTE_MS;
  // Every instant showing this wall time lies within a day of it, so its offset is among the
  // offsets in force a day before, at and a day after (one transition at most in between).
  const offsets = new Set([
    tz.offsetMs(wall - DAY_MS),
    tz.offsetMs(wall),
    tz.offsetMs(wall + DAY_MS),
  ]);
  const candidates = [...offsets].map((offset) => wall - offset);
  const existing = candidates.filter((at) => tz.wallMs(at) === wall);
  if (existing.length > 0) {
    return Math.min(...existing);
  }
  return endOfGap(wall, Math.min(...candidates), Math.max(...candidates), tz);
}

/** Binary-search whole seconds for the first instant whose wall time reaches `wall`. */
function endOfGap(wall: number, before: number, after: number, tz: Zone): number {
  // Invariant: the wall time at `low` is before `wall`, at `high` it is not.
  let low = before / SECOND_MS;
  let high = after / SECOND_MS;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (tz.wallMs(middle * SECOND_MS) >= wall) {
      high = middle;
    } else {
      low = middle;
    }
  }
  return high * SECOND_MS;
}

function fromWallMs(wallMs: number): LocalDate {
  const date = new Date(wallMs);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function required(value: number | undefined): number {
  if (value === undefined) {
    throw new Error("Intl.DateTimeFormat returned an incomplete date");
  }
  return value;
}
