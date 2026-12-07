import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  addPoint,
  addPointInLargestGap,
  copyDay,
  type Limits,
  movePoint,
  nudgeTenths,
  removePoint,
  setMinute,
  setTenths,
  snapMinute,
  snapTenths,
  withDay,
} from "../../src/core/editing";
import {
  type Day,
  dumpWeek,
  MAX_POINTS_PER_DAY,
  parseWeek,
  type Week,
} from "../../src/core/schedule";

const LIMITS: Limits = { minTenths: 50, maxTenths: 300, snapMinutes: 5, stepTenths: 5 };
const DAY: Day = [
  { minute: 0, tenths: 180 },
  { minute: 360, tenths: 210 },
  { minute: 480, tenths: 170 },
];
const day = (...points: [number, number][]): Day => {
  const [first, ...rest] = points.map(([minute, tenths]) => ({ minute, tenths }));
  if (first === undefined) {
    throw new Error("empty");
  }
  return [first, ...rest];
};
const week = (d: Day): Week => [d, d, d, d, d, d, d];
const isValidDay = (d: Day) => parseWeek(dumpWeek(week(d))).ok;

describe("snapping", () => {
  it("rounds minutes to the grid", () => {
    expect([snapMinute(362, 5), snapMinute(363, 5), snapMinute(7, 15)]).toEqual([360, 365, 0]);
  });

  it("rounds values to the step within the limits", () => {
    expect(snapTenths(212, LIMITS)).toBe(210);
    expect(snapTenths(213, LIMITS)).toBe(215);
    expect(snapTenths(400, LIMITS)).toBe(300);
    expect(snapTenths(10, LIMITS)).toBe(50);
  });
});

describe("movePoint", () => {
  it("snaps time and value", () => {
    expect(movePoint(DAY, 1, 403, 223, LIMITS)).toEqual({
      day: day([0, 180], [405, 225], [480, 170]),
      index: 1,
    });
  });

  it("keeps a grid step from the neighbours", () => {
    expect(movePoint(DAY, 1, -50, 210, LIMITS).day[1]?.minute).toBe(5);
    expect(movePoint(DAY, 1, 600, 210, LIMITS).day[1]?.minute).toBe(475);
    expect(movePoint(DAY, 2, 1500, 170, LIMITS).day[2]?.minute).toBe(1435);
  });

  it("keeps the first point at midnight", () => {
    expect(movePoint(DAY, 0, 300, 160, LIMITS).day[0]).toEqual({ minute: 0, tenths: 160 });
  });

  it("keeps the time when neighbours leave no room", () => {
    const tight = day([0, 180], [360, 200], [362, 210], [364, 190]);
    expect(movePoint(tight, 2, 500, 220, LIMITS).day[2]).toEqual({ minute: 362, tenths: 220 });
  });

  it("refuses an index outside the day", () => {
    expect(() => movePoint(DAY, 5, 0, 0, LIMITS)).toThrow(RangeError);
  });
});

describe("values", () => {
  it("sets and nudges values", () => {
    expect(setTenths(DAY, 2, 193, LIMITS).day[2]?.tenths).toBe(195);
    expect(nudgeTenths(DAY, 1, 1, LIMITS).day[1]?.tenths).toBe(215);
    expect(nudgeTenths(DAY, 0, -2, LIMITS).day[0].tenths).toBe(170);
  });
});

describe("setMinute", () => {
  it("re-sorts and follows the point", () => {
    expect(setMinute(DAY, 1, 600)).toEqual({
      ok: true,
      edit: { day: day([0, 180], [480, 170], [600, 210]), index: 2 },
    });
  });

  it.each([
    [0, 300, "first_point"],
    [1, 0, "midnight"],
    [1, 480, "duplicate"],
  ] as const)("refuses index %i minute %i: %s", (index, minute, reason) => {
    expect(setMinute(DAY, index, minute)).toEqual({ ok: false, reason });
  });
});

describe("adding and removing", () => {
  it("adds a snapped point and selects it", () => {
    expect(addPoint(DAY, 722, 233, LIMITS)).toEqual({
      ok: true,
      edit: { day: day([0, 180], [360, 210], [480, 170], [720, 235]), index: 3 },
    });
  });

  it("keeps added points inside the day", () => {
    const result = addPoint(DAY, 2000, 200, LIMITS);
    expect(result.ok && result.edit.day.at(-1)?.minute).toBe(1435);
  });

  it("refuses a point next to another", () => {
    expect(addPoint(DAY, 362, 200, LIMITS)).toEqual({ ok: false, reason: "occupied" });
  });

  it("refuses a 49th point", () => {
    const full = day(
      ...Array.from({ length: MAX_POINTS_PER_DAY }, (_, i): [number, number] => [i * 20, 200]),
    );
    expect(addPoint(full, 1430, 200, LIMITS)).toEqual({ ok: false, reason: "full" });
  });

  it("adds in the middle of the longest interval with its value", () => {
    expect(addPointInLargestGap(DAY, LIMITS)).toEqual({
      ok: true,
      edit: { day: day([0, 180], [360, 210], [480, 170], [960, 170]), index: 3 },
    });
  });

  it("finds no room in a crowded day", () => {
    const crowded = day(...Array.from({ length: 160 }, (_, i): [number, number] => [i * 9, 200]));
    expect(addPointInLargestGap(crowded, LIMITS)).toEqual({ ok: false, reason: "no_room" });
  });

  it("removes a point and selects its neighbour", () => {
    expect(removePoint(DAY, 2)).toEqual({
      ok: true,
      edit: { day: day([0, 180], [360, 210]), index: 1 },
    });
    expect(removePoint(DAY, 1)).toEqual({
      ok: true,
      edit: { day: day([0, 180], [480, 170]), index: 1 },
    });
  });

  it("never removes the first point", () => {
    expect(removePoint(DAY, 0)).toEqual({ ok: false, reason: "first_point" });
    expect(() => removePoint(DAY, 9)).toThrow(RangeError);
  });
});

describe("weeks", () => {
  const other = day([0, 200]);

  it("replaces one day", () => {
    expect(withDay(week(DAY), 3, other)[3]).toBe(other);
    expect(withDay(week(DAY), 3, other)[2]).toBe(DAY);
  });

  it("copies a day onto others", () => {
    const copied = copyDay(withDay(week(DAY), 6, other), 6, [0, 1]);
    expect(copied.map((d) => d === other)).toEqual([true, true, false, false, false, false, true]);
  });
});

describe("properties", () => {
  const dayArb = fc
    .uniqueArray(fc.integer({ min: 1, max: 1439 }), { maxLength: 20 })
    .map((minutes) =>
      day([0, 200], ...minutes.sort((a, b) => a - b).map((m): [number, number] => [m, 200])),
    );

  it("every edit yields a valid day", () => {
    fc.assert(
      fc.property(
        dayArb,
        fc.nat(),
        fc.integer({ min: -100, max: 1600 }),
        fc.integer({ min: 0, max: 400 }),
        (d, pick, minute, tenths) => {
          const index = pick % d.length;
          const results = [
            movePoint(d, index, minute, tenths, LIMITS).day,
            setTenths(d, index, tenths, LIMITS).day,
            ...[
              setMinute(d, index, Math.min(1439, Math.max(0, minute))),
              addPoint(d, minute, tenths, LIMITS),
              removePoint(d, index),
              addPointInLargestGap(d, LIMITS),
            ].flatMap((r) => (r.ok ? [r.edit.day] : [])),
          ];
          expect(results.every(isValidDay)).toBe(true);
        },
      ),
    );
  });
});
