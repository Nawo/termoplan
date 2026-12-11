/**
 * Working with the history the integration sends (spec/api.md): values at an instant, what the
 * whole-house chart draws, statistics and time-axis ticks. Times are epoch ms, values tenths.
 */

import { addDays, type LocalDate, localDateOf, localToUtc, type Zone } from "./zoned";

/** From `at` on the value is `tenths` (or unknown). */
export type Step = readonly [at: number, tenths: number | null];
/** A half-open interval [start, end). */
export type Interval = readonly [start: number, end: number];
/** The plan over [start, end); `null` where there was no plan yet. */
export type PlanPiece = readonly [start: number, end: number, tenths: number | null];
/** A measurement held until the next one; `null` from an instant the sensor was unavailable. */
export type Reading = Step;

/** The value of a step series at `at` (unknown before its first step). */
export function stepAt(steps: readonly Step[], at: number): number | null {
  let value: number | null = null;
  for (const [from, tenths] of steps) {
    if (from > at) {
      break;
    }
    value = tenths;
  }
  return value;
}

/** The planned value at `at`, if the plan covers that instant. */
export function planAt(plan: readonly PlanPiece[], at: number): number | null {
  return plan.find(([start, end]) => start <= at && at < end)?.[2] ?? null;
}

export interface DisplaySegment {
  readonly start: number;
  readonly end: number;
  readonly tenths: number | null;
  /** The device's setpoint differed from the plan (a manual change or a device program). */
  readonly manual: boolean;
  /** The future: the plan, not something that happened. */
  readonly planned: boolean;
}

/**
 * What the whole-house chart draws for one room over [start, end): until `now` the setpoint
 * the device actually had, from `now` on the plan.
 */
export function houseSegments(
  setpoint: readonly Step[],
  plan: readonly PlanPiece[],
  start: number,
  end: number,
  now: number,
): DisplaySegment[] {
  const cuts = new Set<number>([start, end]);
  for (const [at] of setpoint) {
    cuts.add(at);
  }
  for (const [from, to] of plan) {
    cuts.add(from);
    cuts.add(to);
  }
  cuts.add(now);
  const points = [...cuts].filter((t) => t >= start && t <= end).sort((a, b) => a - b);
  const segments: DisplaySegment[] = [];
  for (const [from, to] of pairs(points)) {
    const planned = from >= now;
    const scheduled = planAt(plan, from);
    const actual = planned ? scheduled : stepAt(setpoint, from);
    const segment = {
      start: from,
      end: to,
      tenths: actual,
      manual: !planned && actual !== null && scheduled !== null && actual !== scheduled,
      planned,
    };
    const last = segments.at(-1);
    if (
      // `last` is undefined only for the first segment, whose value is never `undefined`.
      last?.tenths === segment.tenths &&
      last.manual === segment.manual &&
      last.planned === segment.planned
    ) {
      segments[segments.length - 1] = { ...last, end: to };
    } else {
      segments.push(segment);
    }
  }
  return segments;
}

/** The time-weighted mean of the known setpoints; null when none is known. */
export function meanSetpoint(segments: readonly DisplaySegment[]): number | null {
  let weighted = 0;
  let duration = 0;
  for (const segment of segments) {
    if (segment.tenths !== null) {
      weighted += segment.tenths * (segment.end - segment.start);
      duration += segment.end - segment.start;
    }
  }
  return duration > 0 ? weighted / duration : null;
}

/**
 * Rows in the order their setpoint lines are stacked, bottom first: the lowest mean setpoint at
 * the bottom and the highest on top, so lines that meet cross each other as little as possible.
 * Rows without a known setpoint come first; ties keep the given order.
 */
export function stackOrder<T extends { readonly segments: readonly DisplaySegment[] }>(
  rows: readonly T[],
): T[] {
  return rows
    .map((row, index) => ({
      row,
      index,
      mean: meanSetpoint(row.segments) ?? Number.NEGATIVE_INFINITY,
    }))
    .sort((a, b) => (a.mean === b.mean ? a.index - b.index : a.mean - b.mean))
    .map(({ row }) => row);
}

/** A piece of a setpoint line and where it lies among equal setpoints, in line widths. */
export interface StackedSegment extends DisplaySegment {
  /**
   * 0 for a line that meets no other at its value; lines that meet are spread around the value,
   * the first in stack order lowest.
   */
  readonly shift: number;
}

/** A row's setpoint line with each piece's place among equal setpoints. */
export interface StackedLine<T> {
  readonly row: T;
  readonly segments: StackedSegment[];
}

/**
 * Lines that share a value for less than this do not count as meeting: devices report minutes
 * apart, and on the chart such an overlap is a few pixels at most.
 */
export const STACK_MIN_OVERLAP = 5 * 60_000;

/** A stretch of one row's line at one value, and the shift it keeps throughout. */
interface Plateau {
  readonly rank: number;
  readonly tenths: number;
  readonly start: number;
  end: number;
  shift: number;
}

/**
 * Each row's setpoint line with the shift that keeps equal setpoints side by side. A line keeps
 * its place for as long as its own value lasts, so it steps only where its setpoint changes, never
 * because another line comes or goes. A line lies above every line of lower stack order
 * (`stackOrder`) that it meets at its value (for longer than `STACK_MIN_OVERLAP`); the places of
 * lines that meet, directly or through others, are centred on the value, and a line that meets no
 * other lies exactly on it. The lines are returned in stack order. Each row's segments must be in
 * time order and must not overlap, as `houseSegments` makes them.
 */
export function stackSegments<T extends { readonly segments: readonly DisplaySegment[] }>(
  rows: readonly T[],
): StackedLine<T>[] {
  const lines = stackOrder(rows).map((row, rank) => {
    const plateaus: Plateau[] = [];
    for (const s of row.segments) {
      const last = plateaus.at(-1);
      if (s.tenths !== null && last?.end === s.start && last.tenths === s.tenths) {
        last.end = s.end;
      } else if (s.tenths !== null) {
        plateaus.push({ rank, tenths: s.tenths, start: s.start, end: s.end, shift: 0 });
      }
    }
    return { row, plateaus };
  });
  // Plateaus at one value that meet, directly or through others, are centred together.
  const all = lines.flatMap((line) => line.plateaus);
  all.sort((a, b) => a.tenths - b.tenths || a.start - b.start);
  let cluster: Plateau[] = [];
  let until = Number.NEGATIVE_INFINITY;
  for (const plateau of all) {
    if (plateau.tenths !== cluster[0]?.tenths || until - plateau.start <= STACK_MIN_OVERLAP) {
      spread(cluster);
      cluster = [];
      until = Number.NEGATIVE_INFINITY;
    }
    cluster.push(plateau);
    until = Math.max(until, plateau.end);
  }
  spread(cluster);
  return lines.map(({ row, plateaus }) => {
    // Segments and plateaus are both in time order: one pass pairs them up.
    let next = 0;
    const shiftOf = (s: DisplaySegment): number => {
      let plateau = plateaus[next];
      while (plateau !== undefined && plateau.end <= s.start) {
        next += 1;
        plateau = plateaus[next];
      }
      return plateau !== undefined && plateau.start <= s.start ? plateau.shift : 0;
    };
    return { row, segments: row.segments.map((s) => ({ ...s, shift: shiftOf(s) })) };
  });
}

/** Whether two plateaus at one value meet for long enough to need places of their own. */
function meet(a: Plateau, b: Plateau): boolean {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start) > STACK_MIN_OVERLAP;
}

/**
 * Places a cluster's plateaus in layers: each goes just above the highest one of lower stack
 * order that it meets, so the spread is as wide as the lines that really meet, then the layers
 * are centred on the value.
 */
function spread(cluster: readonly Plateau[]): void {
  const placed: { plateau: Plateau; layer: number }[] = [];
  for (const plateau of [...cluster].sort((a, b) => a.rank - b.rank || a.start - b.start)) {
    const below = placed.filter((p) => meet(p.plateau, plateau)).map((p) => p.layer);
    placed.push({ plateau, layer: Math.max(-1, ...below) + 1 });
  }
  const top = Math.max(0, ...placed.map((p) => p.layer));
  for (const { plateau, layer } of placed) {
    plateau.shift = layer - top / 2;
  }
}

/** The parts of intervals inside [start, end). */
export function clipIntervals(
  intervals: readonly Interval[],
  start: number,
  end: number,
): Interval[] {
  return intervals
    .map(([a, b]): Interval => [Math.max(a, start), Math.min(b, end)])
    .filter(([a, b]) => a < b);
}

/** A stretch of time in which the same rows heat, in the order they were given. */
export interface HeatingBand<T> {
  readonly start: number;
  readonly end: number;
  readonly rows: readonly T[];
}

/**
 * Splits time at every start and end of heating into stretches with the same heating rooms, so
 * a chart can share its height among the rooms heating at once. Stretches without heating are
 * left out; neighbours with the same rooms are merged.
 */
export function heatingBands<T extends { readonly heating: readonly Interval[] }>(
  rows: readonly T[],
): HeatingBand<T>[] {
  const cuts = [...new Set(rows.flatMap((row) => row.heating.flat()))].sort((a, b) => a - b);
  const bands: HeatingBand<T>[] = [];
  let previous: number | null = null;
  for (const cut of cuts) {
    if (previous !== null) {
      const from = previous;
      const heating = rows.filter((row) => row.heating.some(([a, b]) => a <= from && cut <= b));
      const last = bands.at(-1);
      if (last?.end === from && sameRows(last.rows, heating)) {
        bands[bands.length - 1] = { ...last, end: cut };
      } else if (heating.length > 0) {
        bands.push({ start: from, end: cut, rows: heating });
      }
    }
    previous = cut;
  }
  return bands;
}

function sameRows<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((row, i) => row === b[i]);
}

/** Minutes of heating within [start, end). */
export function heatingMinutes(intervals: readonly Interval[], start: number, end: number): number {
  return clipIntervals(intervals, start, end).reduce((sum, [a, b]) => sum + (b - a), 0) / 60_000;
}

/** How often heating started within (start, end); heating already on at `start` is not a start. */
export function heatingStarts(intervals: readonly Interval[], start: number, end: number): number {
  return intervals.filter(([a]) => a > start && a < end).length;
}

/**
 * Time-weighted mean distance between the measured temperature (held until the next sample) and
 * the setpoint, in tenths; null when they never overlap.
 */
export function meanDeviation(
  measured: readonly Reading[],
  setpoint: readonly Step[],
  start: number,
  end: number,
): number | null {
  const cuts = [...new Set([start, end, ...measured.map(([t]) => t), ...setpoint.map(([t]) => t)])]
    .filter((t) => t >= start && t <= end)
    .sort((a, b) => a - b);
  let weighted = 0;
  let total = 0;
  for (const [from, to] of pairs(cuts)) {
    const span = to - from;
    const m = stepAt(measured, from);
    const s = stepAt(setpoint, from);
    if (m !== null && s !== null) {
      weighted += Math.abs(m - s) * span;
      total += span;
    }
  }
  return total === 0 ? null : weighted / total;
}

export interface Tick {
  readonly at: number;
  readonly date: LocalDate;
  readonly minute: number;
  /** Local midnight: the label shows the date. */
  readonly midnight: boolean;
}

/**
 * Ticks every `stepHours` hours of local time within [start, end], in the server's time zone.
 * Steps longer than a day tick every `stepHours / 24` days at midnight. Hours a DST gap skips
 * produce no tick.
 */
export function timeTicks(start: number, end: number, tz: Zone, stepHours: number): Tick[] {
  const ticks: Tick[] = [];
  const first = localDateOf(start, tz);
  const last = localDateOf(end, tz);
  const everyDays = Math.max(1, Math.round(stepHours / 24));
  const hours =
    stepHours >= 24
      ? [0]
      : Array.from({ length: Math.ceil(24 / stepHours) }, (_, i) => i * stepHours);
  for (let offset = 0; ; offset += 1) {
    const date = addDays(first, offset);
    if (
      Date.UTC(date.year, date.month - 1, date.day) > Date.UTC(last.year, last.month - 1, last.day)
    ) {
      break;
    }
    if (offset % everyDays !== 0) {
      continue;
    }
    for (const hour of hours) {
      const minute = hour * 60;
      const at = localToUtc(date, minute, tz);
      const wall = tz.wallMs(at);
      const exact = wall === Date.UTC(date.year, date.month - 1, date.day) + minute * 60_000;
      if (exact && at >= start && at <= end) {
        ticks.push({ at, date, minute, midnight: minute === 0 });
      }
    }
  }
  return ticks;
}

/** [start, end) of a local calendar day in the server's time zone (23 or 25 hours on DST days). */
export function dayBounds(date: LocalDate, tz: Zone): Interval {
  return [localToUtc(date, 0, tz), localToUtc(addDays(date, 1), 0, tz)];
}

/** Consecutive pairs: [a, b, c] gives [a, b] and [b, c]. */
function pairs(items: readonly number[]): [number, number][] {
  const result: [number, number][] = [];
  let previous: number | undefined;
  for (const item of items) {
    if (previous !== undefined) {
      result.push([previous, item]);
    }
    previous = item;
  }
  return result;
}
