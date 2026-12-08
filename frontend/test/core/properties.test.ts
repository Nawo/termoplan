/** Property tests: invariants that must hold for every week, zone and instant. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  type Day,
  dumpWeek,
  MAX_POINTS_PER_DAY,
  MAX_TENTHS,
  MIN_TENTHS,
  MINUTES_PER_DAY,
  parseWeek,
  valueAt,
  type Week,
} from "../../src/core/schedule";
import { nextTransition, plannedValue, planSegments } from "../../src/core/timeline";
import { addDays, localDateOf, localToUtc, type Zone, weekdayOf, zone } from "../../src/core/zoned";

// FC_NUM_RUNS=5000 npm test -- properties   (the "thorough" run before releases)
const numRuns = Number(process.env["FC_NUM_RUNS"] ?? 100);
// Scale the per-test timeout with the number of runs. A run takes about 1 ms locally, but tens of
// milliseconds on CI runners with coverage instrumentation, so the floor is generous.
const options = { timeout: Math.max(30_000, numRuns * 50) };
const HOUR_MS = 3_600_000;
const ZONES = Intl.supportedValuesOf("timeZone");
const START_2026 = Date.UTC(2026, 0, 1);
const END_2030 = Date.UTC(2031, 0, 1);

function dayArb(tenths: fc.Arbitrary<number>): fc.Arbitrary<Day> {
  const minute = fc.oneof(
    fc.integer({ min: 1, max: MINUTES_PER_DAY - 1 }),
    fc.integer({ min: 1, max: 240 }),
  );
  return fc
    .tuple(
      tenths,
      fc.uniqueArray(fc.record({ minute, tenths }), {
        selector: (p) => p.minute,
        maxLength: MAX_POINTS_PER_DAY - 1,
      }),
    )
    .map(([first, rest]) => [
      { minute: 0, tenths: first },
      ...rest.sort((a, b) => a.minute - b.minute),
    ]);
}

function weekArb(tenths: fc.Arbitrary<number>): fc.Arbitrary<Week> {
  const day = dayArb(tenths);
  return fc.tuple(day, day, day, day, day, day, day);
}

const anyWeek = weekArb(fc.integer({ min: MIN_TENTHS, max: MAX_TENTHS }));
// Few distinct values make equal neighbours and swallowed changes likely.
const fewValuesWeek = weekArb(fc.constantFrom(180, 200, 210));

const offsetChanges = new Map<string, number[]>();
/** Instants in 2026–2030 at most six hours after each change of the zone's UTC offset. */
function changesOf(tz: Zone): number[] {
  let changes = offsetChanges.get(tz.name);
  if (changes === undefined) {
    changes = [];
    let previous = tz.offsetMs(START_2026);
    for (let at = START_2026 + 6 * HOUR_MS; at < END_2030; at += 6 * HOUR_MS) {
      const offset = tz.offsetMs(at);
      if (offset !== previous) {
        changes.push(at);
        previous = offset;
      }
    }
    offsetChanges.set(tz.name, changes);
  }
  return changes;
}

/** A zone and an instant, half of the time within six hours of an offset change. */
const zonedInstant: fc.Arbitrary<[Zone, number]> = fc
  .tuple(
    fc.constantFrom(...ZONES),
    fc.boolean(),
    fc.nat(),
    fc.integer({ min: -6 * HOUR_MS, max: 6 * HOUR_MS }),
    fc.integer({ min: START_2026, max: END_2030 - 1 }),
  )
  .map(([name, nearChange, pick, delta, anywhere]) => {
    const tz = zone(name);
    const changes = changesOf(tz);
    const base = changes[pick % Math.max(changes.length, 1)];
    return [tz, nearChange && base !== undefined ? base + delta : anywhere];
  });

describe("schedule properties", options, () => {
  it("dump then parse is the identity", () => {
    fc.assert(
      fc.property(anyWeek, (week) => {
        expect(parseWeek(dumpWeek(week))).toEqual({ ok: true, week });
      }),
      { numRuns },
    );
  });

  it("valueAt is the last point not after the minute", () => {
    fc.assert(
      fc.property(
        anyWeek,
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 1439 }),
        (week, weekday, minute) => {
          const day = week[weekday as 0];
          const expected = day.filter((p) => p.minute <= minute).at(-1)?.tenths;
          expect(valueAt(day, minute)).toBe(expected);
        },
      ),
      { numRuns },
    );
  });
});

describe("timeline properties", options, () => {
  it("localToUtc is the earliest instant reaching the wall time", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ZONES),
        fc.integer({ min: START_2026 + 86_400_000, max: END_2030 - 2 * 86_400_000 }),
        fc.integer({ min: 0, max: 1438 }),
        (name, someDay, minute) => {
          const tz = zone(name);
          const date = localDateOf(someDay, tz);
          const wall = Date.UTC(date.year, date.month - 1, date.day) + minute * 60_000;
          const at = localToUtc(date, minute, tz);
          expect(tz.wallMs(at)).toBeGreaterThanOrEqual(wall);
          expect(tz.wallMs(at - 1000)).toBeLessThan(wall);
          expect(localToUtc(date, minute + 1, tz)).toBeGreaterThanOrEqual(at);
        },
      ),
      { numRuns },
    );
  });

  it("nextTransition is the first real change", () => {
    fc.assert(
      fc.property(
        fewValuesWeek,
        zonedInstant,
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (week, [tz, at], fraction) => {
          const current = plannedValue(week, at, tz);
          const change = nextTransition(week, at, tz);
          fc.pre(change !== null);
          const probe = Math.min(at + Math.floor((change.at - at) * fraction), change.at - 1);
          expect(change.at).toBeGreaterThan(at);
          expect(change.tenths).not.toBe(current);
          expect(plannedValue(week, change.at, tz)).toBe(change.tenths);
          expect(plannedValue(week, change.at - 1, tz)).toBe(current);
          expect(plannedValue(week, probe, tz)).toBe(current);
        },
      ),
      { numRuns },
    );
  });

  it("there is no next transition only for constant weeks", () => {
    fc.assert(
      fc.property(fewValuesWeek, zonedInstant, (week, [tz, at]) => {
        const constant = new Set(week.flatMap((day) => day.map((p) => p.tenths))).size === 1;
        expect(nextTransition(week, at, tz) === null).toBe(constant);
      }),
      { numRuns },
    );
  });

  it("planSegments tile the range", () => {
    fc.assert(
      fc.property(
        fewValuesWeek,
        zonedInstant,
        fc.integer({ min: 0, max: 72 * HOUR_MS }),
        (week, [tz, start], length) => {
          const end = start + length;
          const segments = planSegments(week, start, end, tz);
          const bounds = [start, ...segments.map((s) => s.end)];
          expect(segments.map((s) => s.start)).toEqual(bounds.slice(0, -1));
          expect(segments.length === 0 || bounds.at(-1) === end).toBe(true);
          for (const [i, s] of segments.entries()) {
            expect(s.start).toBeLessThan(s.end);
            expect(plannedValue(week, s.start, tz)).toBe(s.tenths);
            expect(segments[i + 1]?.tenths).not.toBe(s.tenths);
          }
        },
      ),
      { numRuns },
    );
  });

  it("plannedValue follows the wall clock outside folds", () => {
    fc.assert(
      fc.property(anyWeek, zonedInstant, (week, [tz, at]) => {
        const wall = tz.wallMs(at);
        const date = localDateOf(at, tz);
        const minute = Math.floor((wall - Date.UTC(date.year, date.month - 1, date.day)) / 60_000);
        const minuteStart = localToUtc(date, minute, tz);
        // During the repeated hour of a fold the plan deliberately does not follow the wall clock.
        fc.pre(at - minuteStart >= 0 && at - minuteStart < 60_000);
        expect(plannedValue(week, at, tz)).toBe(valueAt(week[weekdayOf(date)], minute));
      }),
      { numRuns },
    );
  });

  it("addDays and weekdayOf agree with the calendar", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: START_2026, max: END_2030 }),
        fc.integer({ min: -400, max: 400 }),
        (at, days) => {
          const date = localDateOf(at, zone("UTC"));
          const moved = addDays(date, days);
          const expected = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
          expect(moved).toEqual({
            year: expected.getUTCFullYear(),
            month: expected.getUTCMonth() + 1,
            day: expected.getUTCDate(),
          });
          expect(weekdayOf(moved)).toBe((expected.getUTCDay() + 6) % 7);
        },
      ),
      { numRuns },
    );
  });
});
