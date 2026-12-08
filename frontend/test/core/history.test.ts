import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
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
