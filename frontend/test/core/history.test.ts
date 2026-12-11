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

  const minutes = (start: number, end: number, tenths: number | null) =>
    segment(start * M, end * M, tenths);

  it("keeps a line's place while its value lasts: no step when another line comes or goes", () => {
    // "a" and "b" hold 19 °C all day; "c" joins them from 30 to 60, then leaves for 20 °C.
    const rows = [
      { key: "a", segments: [minutes(0, 100, 190)] },
      { key: "b", segments: [minutes(0, 100, 190)] },
      { key: "c", segments: [minutes(0, 30, 210), minutes(30, 60, 190), minutes(60, 100, 200)] },
    ];
    const shifts = Object.fromEntries(
      stackSegments(rows).map(({ row, segments }) => [
        row.key,
        segments.map((s) => [s.start / M, s.end / M, s.shift]),
      ]),
    );
    expect(shifts).toEqual({
      // One place each for the whole day, whether "c" is there or not.
      a: [[0, 100, -1]],
      b: [[0, 100, 0]],
      // Alone at 21 °C and at 20 °C, so exactly on those values.
      c: [
        [0, 30, 0],
        [30, 60, 1],
        [60, 100, 0],
      ],
    });
  });

  it("lays a line that never meets another on its value; one that met keeps its place", () => {
    // All at 18 °C until 50; then "warm" is alone at 22 °C, the other two stay at 18 °C.
    const rows = [
      { key: "warm", segments: [minutes(0, 50, 180), minutes(50, 100, 220)] },
      { key: "cool", segments: [minutes(0, 100, 180)] },
      { key: "cool too", segments: [minutes(0, 100, 180)] },
    ];
    const shifts = stackSegments(rows).map(({ row, segments }) => [
      row.key,
      segments.map((s) => s.shift),
    ]);
    expect(shifts).toEqual([
      ["cool", [-1]],
      ["cool too", [0]],
      ["warm", [1, 0]],
    ]);
  });

  it("joins a line's pieces at one value into one place, and separates places by gaps", () => {
    const rows = [
      // Known only from 20 to 70.
      { key: "short", segments: [minutes(20, 70, 200)] },
      // Planned from 45 on, still the same value: one place for both pieces.
      { key: "long", segments: [minutes(0, 45, 200), { ...minutes(45, 75, 200), planned: true }] },
      // Back at 20 °C after a gap, when nothing else is there: alone again.
      {
        key: "later",
        segments: [minutes(0, 10, 200), minutes(10, 80, null), minutes(80, 90, 200)],
      },
    ];
    const lines = Object.fromEntries(
      stackSegments(rows).map(({ row, segments }) => [
        row.key,
        segments.map((s) => [s.start / M, s.end / M, s.planned, s.shift]),
      ]),
    );
    expect(lines).toEqual({
      short: [[20, 70, false, -1]],
      long: [
        [0, 45, false, 0],
        [45, 75, true, 0],
      ],
      later: [
        [0, 10, false, 1],
        [10, 80, false, 0],
        [80, 90, false, 0],
      ],
    });
  });

  it("keeps every segment as it is, gaps and manual stretches included", () => {
    const manual = { ...minutes(30, 60, 200), manual: true };
    const rows = [
      {
        key: "a",
        segments: [minutes(0, 30, 200), manual, minutes(60, 80, null), minutes(80, 90, 200)],
      },
      { key: "b", segments: [minutes(0, 20, 150), minutes(20, 90, 160)] },
    ];
    const [, a] = stackSegments(rows);
    expect(a?.segments.map((s) => [s.start / M, s.end / M, s.tenths, s.manual, s.shift])).toEqual([
      [0, 30, 200, false, 0],
      [30, 60, 200, true, 0],
      [60, 80, null, false, 0],
      [80, 90, 200, false, 0],
    ]);
  });
  it("spreads a line only as far as the lines it really meets", () => {
    // The hall holds 20 °C all day; four rooms pass through 20 °C one after another.
    const rooms = [210, 220, 230, 240].map((other, i) => ({
      key: `room ${String(i)}`,
      segments: [
        ...(i > 0 ? [minutes(0, i * 100, other)] : []),
        minutes(i * 100, i * 100 + 50, 200),
        minutes(i * 100 + 50, 600, other),
      ],
    }));
    const lines = stackSegments([{ key: "hall", segments: [minutes(0, 600, 200)] }, ...rooms]);
    const shifts = Object.fromEntries(
      lines.map(({ row, segments }) => [row.key, segments.map((s) => [s.tenths, s.shift])]),
    );
    // Never more than two at 20 °C at once: half a line width either way, not four rooms' worth.
    expect(shifts["hall"]).toEqual([[200, -0.5]]);
    expect(shifts["room 0"]).toEqual([
      [200, 0.5],
      [210, 0],
    ]);
    expect(shifts["room 3"]).toEqual([
      [240, 0],
      [200, 0.5],
      [240, 0],
    ]);
  });

  it("does not count lines that only touch, or overlap for a few minutes, as meeting", () => {
    const rows = [
      { key: "a", segments: [minutes(0, 30, 200), minutes(30, 60, 210)] },
      // Starts where "a" leaves 20 °C.
      { key: "b", segments: [minutes(0, 30, 190), minutes(30, 60, 200)] },
      // At 20 °C two minutes before "b" leaves it: a late report, not a meeting.
      { key: "c", segments: [minutes(0, 58, 220), minutes(58, 90, 200)] },
    ];
    const shifts = stackSegments(rows).flatMap(({ segments }) => segments.map((s) => s.shift));
    expect(shifts).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("keeps a late report from stacking lines or pulling a line into a group", () => {
    const keyed = (rows: { key: string; segments: ReturnType<typeof minutes>[] }[]) =>
      Object.fromEntries(
        stackSegments(rows).map(({ row, segments }) => [row.key, segments.map((s) => s.shift)]),
      );
    // "b" and "c" both meet the long line, but each other for two minutes only: one layer.
    expect(
      keyed([
        { key: "long", segments: [minutes(0, 100, 200)] },
        { key: "b", segments: [minutes(0, 30, 210), minutes(30, 60, 200), minutes(60, 100, 210)] },
        { key: "c", segments: [minutes(0, 58, 220), minutes(58, 90, 200), minutes(90, 100, 220)] },
      ]),
    ).toEqual({ long: [-0.5], b: [0, 0.5, 0], c: [0, 0.5, 0] });
    // "z" comes to 20 °C two minutes before the pair leaves it: it stays on the value.
    expect(
      keyed([
        { key: "x", segments: [minutes(0, 50, 200), minutes(50, 100, 180)] },
        { key: "y", segments: [minutes(0, 50, 200), minutes(50, 100, 190)] },
        { key: "z", segments: [minutes(0, 48, 230), minutes(48, 100, 200)] },
      ]),
    ).toEqual({ x: [-0.5, 0], y: [0.5, 0], z: [0, 0] });
  });

  it("gives a line that comes back to a value its place there again", () => {
    const lines = stackSegments([
      { key: "long", segments: [minutes(0, 100, 200)] },
      {
        key: "back",
        segments: [
          minutes(0, 10, 220),
          minutes(10, 30, 200),
          minutes(30, 50, 210),
          minutes(50, 70, 200),
          minutes(70, 100, 220),
        ],
      },
    ]);
    expect(lines.map(({ segments }) => segments.map((s) => s.shift))).toEqual([
      [-0.5],
      [0, 0.5, 0, 0.5, 0],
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
