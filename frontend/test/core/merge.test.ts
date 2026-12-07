import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { withDay } from "../../src/core/editing";
import { mergeWeeks, sameDay, sameWeek } from "../../src/core/merge";
import type { Day, Week, Weekday } from "../../src/core/schedule";

const a: Day = [{ minute: 0, tenths: 180 }];
const b: Day = [{ minute: 0, tenths: 200 }];
const c: Day = [{ minute: 0, tenths: 220 }];
const longer: Day = [
  { minute: 0, tenths: 180 },
  { minute: 60, tenths: 200 },
];
const base: Week = [a, a, a, a, a, a, a];

describe("sameDay and sameWeek", () => {
  it("compare by value", () => {
    expect(sameDay(a, [{ minute: 0, tenths: 180 }])).toBe(true);
    expect(sameDay(a, b)).toBe(false);
    expect(sameDay(a, longer)).toBe(false);
    expect(
      sameDay(longer, [
        { minute: 0, tenths: 180 },
        { minute: 90, tenths: 200 },
      ]),
    ).toBe(false);
    expect(sameWeek(base, [a, a, a, a, a, a, [{ minute: 0, tenths: 180 }]])).toBe(true);
    expect(sameWeek(base, withDay(base, 4, b))).toBe(false);
  });
});

describe("mergeWeeks", () => {
  it("takes each side's changes and reports days both changed differently", () => {
    const mine = withDay(withDay(withDay(base, 0, b), 2, b), 3, b);
    const theirs = withDay(withDay(withDay(base, 1, c), 2, c), 3, b);

    const result = mergeWeeks(base, mine, theirs);

    expect(result.week).toEqual([b, c, b, b, a, a, a]);
    expect(result.conflicts).toEqual([2]);
  });

  it("without a base, every differing day is a conflict", () => {
    expect(mergeWeeks(null, withDay(base, 5, b), base).conflicts).toEqual([5]);
    expect(mergeWeeks(null, base, base).conflicts).toEqual([]);
  });

  const day = fc.constantFrom(a, b, c, longer);
  const week = fc.tuple(day, day, day, day, day, day, day);

  it("an unchanged side yields the other side", () => {
    fc.assert(
      fc.property(week, week, (start, changed) => {
        expect(mergeWeeks(start, start, changed)).toEqual({ week: changed, conflicts: [] });
        expect(mergeWeeks(start, changed, start)).toEqual({ week: changed, conflicts: [] });
      }),
    );
  });

  it("conflicts are exactly the days both sides changed differently", () => {
    fc.assert(
      fc.property(week, week, week, (start, mine, theirs) => {
        const expected = ([0, 1, 2, 3, 4, 5, 6] as Weekday[]).filter(
          (d) =>
            !sameDay(mine[d], start[d]) &&
            !sameDay(theirs[d], start[d]) &&
            !sameDay(mine[d], theirs[d]),
        );
        expect(mergeWeeks(start, mine, theirs).conflicts).toEqual(expected);
      }),
    );
  });
});
