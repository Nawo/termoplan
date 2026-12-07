/** Chart geometry: scales, the stepped plan line, ticks and label placement (pure, in pixels). */

import type { Day } from "./schedule";
import { MINUTES_PER_DAY } from "./schedule";

export interface Scale {
  (value: number): number;
  invert(pixel: number): number;
}

/** A linear map from `[d0, d1]` to `[r0, r1]` with its inverse. */
export function linearScale(d0: number, d1: number, r0: number, r1: number): Scale {
  const k = (r1 - r0) / (d1 - d0);
  const scale = (value: number) => r0 + (value - d0) * k;
  scale.invert = (pixel: number) => d0 + (pixel - r0) / k;
  return scale;
}

/** SVG path of a day's plan as steps from 00:00 to 24:00. */
export function stepPath(
  day: Day,
  x: (minute: number) => number,
  y: (tenths: number) => number,
): string {
  let path = `M${fmt(x(0))},${fmt(y(day[0].tenths))}`;
  for (const point of day.slice(1)) {
    path += `H${fmt(x(point.minute))}V${fmt(y(point.tenths))}`;
  }
  return `${path}H${fmt(x(MINUTES_PER_DAY))}`;
}

export interface ValueRange {
  readonly low: number;
  readonly high: number;
}

/**
 * The value axis in tenths: at least 10–26 °C (the usual heating range, which keeps half-degree
 * steps easy to drag), widened to fit the plan with a degree of margin, in whole two-degree
 * steps, and never beyond what the device accepts.
 */
export function displayRange(values: readonly number[], device: ValueRange): ValueRange {
  const low = Math.min(100, Math.min(...values) - 10);
  const high = Math.max(260, Math.max(...values) + 10);
  return {
    low: Math.max(Math.floor(low / 20) * 20, Math.floor(device.low / 10) * 10),
    high: Math.min(Math.ceil(high / 20) * 20, Math.ceil(device.high / 10) * 10),
  };
}

/** Grid lines of the value axis, every two degrees. */
export function valueTicks(range: ValueRange): number[] {
  const ticks: number[] = [];
  for (let v = Math.ceil(range.low / 20) * 20; v <= range.high; v += 20) {
    ticks.push(v);
  }
  return ticks;
}

/** Grid lines of the time axis: every three hours, every six on narrow charts. */
export function hourTicks(narrow: boolean): number[] {
  const step = narrow ? 360 : 180;
  const ticks: number[] = [];
  for (let m = 0; m <= MINUTES_PER_DAY; m += step) {
    ticks.push(m);
  }
  return ticks;
}

export interface Box {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

export interface Label extends Box {
  readonly anchor: "start" | "end";
  readonly textX: number;
  readonly textY: number;
}

export interface LabelOptions {
  /** The selected point gets its label first and always gets one. */
  readonly selected: number | null;
  /** Areas labels must avoid besides the points themselves, e.g. the "now" caption. */
  readonly obstacles: readonly Box[];
  /** The plotting area; labels stay inside it. */
  readonly bounds: Box;
  readonly labelWidth: number;
}

const POINT_HALF = 8;
const GAP = 10;
const HEIGHT = 15;

/**
 * Place value labels next to points so that they overlap neither each other, nor points, nor the
 * obstacles: above the point if possible, else below, else none (except for the selected point).
 */
export function placeLabels(
  points: readonly { readonly x: number; readonly y: number }[],
  options: LabelOptions,
): (Label | null)[] {
  const { bounds, labelWidth } = options;
  const taken: Box[] = [
    ...points.map((p) => ({
      x0: p.x - POINT_HALF,
      x1: p.x + POINT_HALF,
      y0: p.y - POINT_HALF,
      y1: p.y + POINT_HALF,
    })),
    ...options.obstacles,
  ];
  const fits = (b: Box) =>
    b.x0 >= bounds.x0 &&
    b.x1 <= bounds.x1 &&
    b.y0 >= bounds.y0 &&
    b.y1 <= bounds.y1 &&
    !taken.some((o) => overlaps(b, o));

  const labels: (Label | null)[] = points.map(() => null);
  const order = points
    .map((p, i) => ({ p, i }))
    .sort((a, b) => Number(b.i === options.selected) - Number(a.i === options.selected));
  for (const { p, i } of order) {
    const right = p.x > bounds.x1 - labelWidth - GAP - 20;
    const x0 = right ? p.x - GAP - labelWidth : p.x + GAP;
    const above = { x0, x1: x0 + labelWidth, y0: p.y - GAP - HEIGHT + 2, y1: p.y - GAP + 2 };
    const below = { x0, x1: x0 + labelWidth, y0: p.y + GAP - 2, y1: p.y + GAP - 2 + HEIGHT };
    const box = [above, below].find(fits) ?? (i === options.selected ? above : null);
    if (box !== null) {
      taken.push(box);
      labels[i] = {
        ...box,
        anchor: right ? "end" : "start",
        textX: right ? box.x1 : box.x0,
        textY: box.y1 - 3,
      };
    }
  }
  return labels;
}

/** Whether two boxes overlap (touching edges do not count). */
export function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

function fmt(value: number): string {
  return String(Math.round(value * 100) / 100);
}
