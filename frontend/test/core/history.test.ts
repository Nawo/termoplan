import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  heatingBands,
  meanSetpoint,
  stackOrder,
  stackSegments,
  clipIntervals,
  dayBounds,
  heatingMinutes,
  heatingStarts,
  houseSegments,
  meanDeviation,
  planAt,
  stepAt,
  timeTicks,
} from "../../src/core/history";
import { zone } from "../../src/core/zoned";

const M = 60_000;
const H = 60 * M;

describe("values at an instant", () => {
  it("reads steps and plan pieces", () => {
    const steps = [
      [10, 180],
      [20, null],
      [30, 210],
    ] as const;
    expect([stepAt(steps, 5), stepAt(steps, 10), stepAt(steps, 25), stepAt(steps, 99)]).toEqual([
      null,
      180,
      null,
      210,
    ]);
    const plan = [
      [0, 10, null],
      [10, 20, 190],
    ] as const;
    expect([planAt(plan, 5), planAt(plan, 10), planAt(plan, 20)]).toEqual([null, 190, null]);
  });
});

describe("houseSegments", () => {
  const plan = [
    [0, 6 * H, 180],
    [6 * H, 24 * H, 210],
  ] as const;

  it("uses the actual setpoint until now and the plan afterwards, marking deviations", () => {
    const setpoint = [
      [0, 180],
      [6 * H, 210],
      [8 * H, 230],
      [9 * H, 210],
    ] as const;
    expect(houseSegments(setpoint, plan, 0, 24 * H, 12 * H)).toEqual([
      { start: 0, end: 6 * H, tenths: 180, manual: false, planned: false },
      { start: 6 * H, end: 8 * H, tenths: 210, manual: false, planned: false },
      { start: 8 * H, end: 9 * H, tenths: 230, manual: true, planned: false },
      { start: 9 * H, end: 12 * H, tenths: 210, manual: false, planned: false },
      { start: 12 * H, end: 24 * H, tenths: 210, manual: false, planned: true },
    ]);
  });

  it("shows unknown setpoints as gaps and only the plan for the future", () => {
    expect(houseSegments([[2 * H, null]], plan, 0, 4 * H, 3 * H)).toEqual([
      { start: 0, end: 3 * H, tenths: null, manual: false, planned: false },
      { start: 3 * H, end: 4 * H, tenths: 180, manual: false, planned: true },
    ]);
    expect(houseSegments([], plan, 0, 24 * H, -1)).toEqual([
      { start: 0, end: 6 * H, tenths: 180, manual: false, planned: true },
      { start: 6 * H, end: 24 * H, tenths: 210, manual: false, planned: true },
    ]);
  });
});

describe("heatingBands", () => {
  it("is empty without heating", () => {
    expect(heatingBands([])).toEqual([]);
    expect(heatingBands([{ key: "a", heating: [] }])).toEqual([]);
  });

  it("keeps rooms apart when the same rooms heat again after a pause", () => {
    const keys = heatingBands([
      {
        key: "a",
        heating: [
          [0, 5],
          [8, 9],
        ],
      },
    ]).map((b) => [b.start, b.end]);
    expect(keys).toEqual([
      [0, 5],
      [8, 9],
    ]);
  });

  it("shares stretches between the rooms heating at once, in row order", () => {
    const bands = heatingBands([
      { key: "a", heating: [[10, 40]] },
      {
        key: "b",
        heating: [
          [20, 30],
          [50, 60],
        ],
      },
    ]).map((b) => ({ start: b.start, end: b.end, keys: b.rows.map((r) => r.key) }));

    expect(bands).toEqual([
      { start: 10, end: 20, keys: ["a"] },
      { start: 20, end: 30, keys: ["a", "b"] },
      { start: 30, end: 40, keys: ["a"] },
      { start: 50, end: 60, keys: ["b"] },
    ]);
  });

  it("merges touching intervals of the same rooms", () => {
    const bands = heatingBands([
      {
        key: "a",
        heating: [
          [0, 10],
          [10, 20],
        ],
      },
      { key: "b", heating: [[5, 8]] },
    ]).map((b) => ({ start: b.start, end: b.end, keys: b.rows.map((r) => r.key) }));

    expect(bands).toEqual([
      { start: 0, end: 5, keys: ["a"] },
      { start: 5, end: 8, keys: ["a", "b"] },
      { start: 8, end: 20, keys: ["a"] },
    ]);
  });

  it("covers exactly the union of heating, never overlapping", () => {
    const interval = fc
      .tuple(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 1, max: 20 }))
      .map(([a, d]): readonly [number, number] => [a, a + d]);
    fc.assert(
      fc.property(fc.array(fc.array(interval, { maxLength: 4 }), { maxLength: 4 }), (lists) => {
        const rows = lists.map((heating, i) => ({ key: String(i), heating }));
        const bands = heatingBands(rows);
        for (let t = 0; t < 130; t += 1) {
          const heating = rows.filter((r) => r.heating.some(([a, b]) => a <= t && t < b));
          const here = bands.filter((b) => b.start <= t && t < b.end);
          expect(here.length).toBeLessThanOrEqual(1);
          expect(here[0]?.rows ?? []).toEqual(heating);
        }
      }),
    );
  });
});

describe("stacking setpoint lines", () => {
  const segment = (start: number, end: number, tenths: number | null) => ({
    start,
    end,
    tenths,
    manual: false,
    planned: false,
  });

  it("weights setpoints by their duration and skips unknown ones", () => {
    expect(meanSetpoint([segment(0, 30, 180), segment(30, 40, 220), segment(40, 90, null)])).toBe(
      190,
    );
    expect(meanSetpoint([segment(0, 10, null)])).toBeNull();
    expect(meanSetpoint([])).toBeNull();
  });

  it("stacks the lowest mean at the bottom, unknown first, ties in the given order", () => {
    const rows = [
      { key: "warm", segments: [segment(0, 10, 220)] },
      { key: "cool", segments: [segment(0, 10, 180)] },
      { key: "none", segments: [segment(0, 10, null)] },
      { key: "cool too", segments: [segment(0, 10, 180)] },
    ];
    expect(stackOrder(rows).map((r) => r.key)).toEqual(["none", "cool", "cool too", "warm"]);
  });

  it("spreads only equal setpoints; a line alone lies on its value", () => {
    // All at 18 °C until 50; then "warm" is alone at 22 °C and the other two stay together.
    const rows = [
      { key: "warm", segments: [segment(0, 50, 180), segment(50, 100, 220)] },
      { key: "cool", segments: [segment(0, 100, 180)] },
      { key: "cool too", segments: [segment(0, 100, 180)] },
    ];
    const shifts = stackSegments(rows).map(({ row, segments }) => [
      row.key,
      segments.map((s) => [s.start, s.end, s.tenths, s.shift]),
    ]);
    expect(shifts).toEqual([
      [
        "cool",
        [
          [0, 50, 180, -1],
          [50, 100, 180, -0.5],
        ],
      ],
      [
        "cool too",
        [
          [0, 50, 180, 0],
          [50, 100, 180, 0.5],
        ],
      ],
      [
        "warm",
        [
          [0, 50, 180, 1],
          [50, 100, 220, 0],
        ],
      ],
    ]);
  });

  it("shares space only while rows overlap in time, also with boundaries that do not line up", () => {
    const rows = [
      // Known only from 20 to 70.
      { key: "short", segments: [segment(20, 70, 200)] },
      { key: "long", segments: [segment(0, 45, 200), { ...segment(45, 100, 200), planned: true }] },
    ];
    const lines = Object.fromEntries(
      stackSegments(rows).map(({ row, segments }) => [
        row.key,
        segments.map((s) => [s.start, s.end, s.planned, s.shift]),
      ]),
    );
    expect(lines).toEqual({
      // Another row's cut at 45 changes nothing for it: one piece.
      short: [[20, 70, false, -0.5]],
      // The future part stays a piece of its own even where its place does not change.
      long: [
        [0, 20, false, 0],
        [20, 45, false, 0.5],
        [45, 70, true, 0.5],
        [70, 100, true, 0],
      ],
    });
  });

  it("joins pieces that keep their place, and keeps gaps and manual stretches apart", () => {
    const manual = { ...segment(30, 60, 200), manual: true };
    const rows = [
      // Its own cuts at 30 and 60, and another row's at 20, split nothing visible.
      {
        key: "a",
        segments: [segment(0, 30, 200), manual, segment(60, 80, null), segment(80, 90, 200)],
      },
      { key: "b", segments: [segment(0, 20, 150), segment(20, 90, 160)] },
    ];
    const [, a] = stackSegments(rows);
    expect(a?.segments.map((s) => [s.start, s.end, s.tenths, s.manual, s.shift])).toEqual([
      [0, 30, 200, false, 0],
      [30, 60, 200, true, 0],
      [60, 80, null, false, 0],
      [80, 90, 200, false, 0],
    ]);
  });
});

describe("statistics", () => {
  const heating = [
    [0, 30 * M],
    [60 * M, 90 * M],
    [150 * M, 200 * M],
  ] as const;

  it("clips intervals and counts minutes and starts", () => {
    expect(clipIntervals(heating, 20 * M, 160 * M)).toEqual([
      [20 * M, 30 * M],
      [60 * M, 90 * M],
      [150 * M, 160 * M],
    ]);
    expect(heatingMinutes(heating, 20 * M, 160 * M)).toBe(50);
    expect(heatingStarts(heating, 0, 160 * M)).toBe(2);
    expect(heatingStarts(heating, 0, 150 * M)).toBe(1);
  });

  it("weights the deviation from the setpoint by time", () => {
    const measured = [
      [0, 190],
      [30 * M, 200],
    ] as const;
    const setpoint = [
      [0, 200],
      [45 * M, null],
    ] as const;
    // 30 min off by 1.0 °C, 15 min on target, the rest without a setpoint.
    expect(meanDeviation(measured, setpoint, 0, 60 * M)).toBeCloseTo(10 * (30 / 45));
    expect(meanDeviation([], setpoint, 0, 60 * M)).toBeNull();
  });

  it("the deviation lies between the smallest and largest difference", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 100, max: 300 }))),
        fc.integer({ min: 100, max: 300 }),
        (raw, target) => {
          const measured = [...new Map(raw).entries()].sort((a, b) => a[0] - b[0]);
          const result = meanDeviation(measured, [[0, target]], 0, 1000);
          if (measured.length === 0 || (measured[0]?.[0] ?? 0) >= 1000) {
            expect(result).toBeNull();
            return;
          }
          const diffs = measured.map(([, v]) => Math.abs(v - target));
          expect(result).toBeGreaterThanOrEqual(Math.min(...diffs) - 1e-9);
          expect(result).toBeLessThanOrEqual(Math.max(...diffs) + 1e-9);
        },
      ),
    );
  });
});

describe("time axis", () => {
  const warsaw = zone("Europe/Warsaw");

  it("ticks local hours and dates", () => {
    const [start, end] = dayBounds({ year: 2027, month: 1, day: 4 }, warsaw);
    const ticks = timeTicks(start, end, warsaw, 6);
    expect(ticks.map((t) => [t.minute, t.midnight, t.date.day])).toEqual([
      [0, true, 4],
      [360, false, 4],
      [720, false, 4],
      [1080, false, 4],
      [0, true, 5],
    ]);
  });

  it("knows that DST days have 23 and 25 hours and skips missing hours", () => {
    const spring = dayBounds({ year: 2027, month: 3, day: 28 }, warsaw);
    const autumn = dayBounds({ year: 2027, month: 10, day: 31 }, warsaw);
    expect((spring[1] - spring[0]) / H).toBe(23);
    expect((autumn[1] - autumn[0]) / H).toBe(25);
    const hours = timeTicks(spring[0], spring[1], warsaw, 1).map((t) => t.minute / 60);
    expect(hours).not.toContain(2);
    expect(hours).toHaveLength(24);
  });

  it("ticks every few days for long ranges", () => {
    const start = dayBounds({ year: 2027, month: 1, day: 1 }, warsaw)[0];
    const ticks = timeTicks(start, start + 7 * 24 * H, warsaw, 48);
    expect(ticks.map((t) => t.date.day)).toEqual([1, 3, 5, 7]);
    expect(timeTicks(start + H, start + 2 * H, warsaw, 24)).toEqual([]);
  });
});
