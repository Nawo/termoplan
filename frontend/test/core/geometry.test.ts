import { describe, expect, it } from "vitest";

import {
  displayRange,
  hourTicks,
  linearScale,
  overlaps,
  placeLabels,
  stepPath,
  valueTicks,
} from "../../src/core/geometry";
import type { Day } from "../../src/core/schedule";

describe("scales and paths", () => {
  it("maps and inverts", () => {
    const x = linearScale(0, 1440, 40, 760);
    expect(x(720)).toBe(400);
    expect(x.invert(400)).toBe(720);
    const y = linearScale(100, 260, 200, 40);
    expect(y(180)).toBe(120);
    expect(y.invert(120)).toBe(180);
  });

  it("draws steps from midnight to midnight", () => {
    const day: Day = [
      { minute: 0, tenths: 180 },
      { minute: 360, tenths: 210 },
    ];
    const x = linearScale(0, 1440, 0, 144);
    const y = (t: number) => 300 - t;
    expect(stepPath(day, x, y)).toBe("M0,120H36V90H144");
    expect(stepPath(day, (m) => m / 7, y)).toBe("M0,120H51.43V90H205.71");
  });
});

describe("axes", () => {
  it("shows at least 10–26 °C and widens in two-degree steps", () => {
    const device = { low: 50, high: 300 };
    expect(displayRange([180, 210], device)).toEqual({ low: 100, high: 260 });
    expect(displayRange([70, 285], device)).toEqual({ low: 60, high: 300 });
  });

  it("never goes beyond the device", () => {
    expect(displayRange([180], { low: 155, high: 215 })).toEqual({ low: 150, high: 220 });
  });

  it("ticks values every two degrees", () => {
    expect(valueTicks({ low: 150, high: 220 })).toEqual([160, 180, 200, 220]);
  });

  it("ticks hours every three, or six on narrow charts", () => {
    expect(hourTicks(false)).toEqual([0, 180, 360, 540, 720, 900, 1080, 1260, 1440]);
    expect(hourTicks(true)).toEqual([0, 360, 720, 1080, 1440]);
  });
});

describe("placeLabels", () => {
  const bounds = { x0: 40, x1: 600, y0: 0, y1: 260 };
  const options = { selected: null, obstacles: [], bounds, labelWidth: 40 };

  it("puts labels above, to the right of the point", () => {
    const [label] = placeLabels([{ x: 100, y: 150 }], options);
    expect(label).toEqual({
      x0: 110,
      x1: 150,
      y0: 127,
      y1: 142,
      anchor: "start",
      textX: 110,
      textY: 139,
    });
  });

  it("anchors labels near the right edge to the left", () => {
    const [label] = placeLabels([{ x: 590, y: 150 }], options);
    expect(label?.anchor).toBe("end");
    expect(label?.textX).toBe(580);
  });

  it("goes below when above is blocked, and skips when both are", () => {
    const labels = placeLabels([{ x: 100, y: 150 }], {
      ...options,
      obstacles: [{ x0: 100, x1: 160, y0: 120, y1: 145 }],
    });
    expect(labels[0]?.y0).toBe(158);
    const none = placeLabels([{ x: 100, y: 150 }], {
      ...options,
      obstacles: [{ x0: 100, x1: 160, y0: 100, y1: 200 }],
    });
    expect(none).toEqual([null]);
  });

  it("keeps labels inside the plot", () => {
    expect(placeLabels([{ x: 100, y: 5 }], options)[0]?.y0).toBe(13);
    expect(placeLabels([{ x: 30, y: 100 }], options)[0]?.x0).toBe(40);
  });

  it("gives the selected point a label first and always", () => {
    const points = [
      { x: 100, y: 150 },
      { x: 104, y: 150 },
    ];
    const labels = placeLabels(points, { ...options, selected: 1 });
    expect(labels[1]?.y0).toBe(127);
    expect(labels[0]?.y0).toBe(158);
    const forced = placeLabels([{ x: 100, y: 150 }], {
      ...options,
      selected: 0,
      obstacles: [{ x0: 100, x1: 160, y0: 100, y1: 200 }],
    });
    expect(forced[0]?.y0).toBe(127);
  });

  it("detects overlaps but not touching edges", () => {
    const box = { x0: 0, x1: 10, y0: 0, y1: 10 };
    expect(overlaps(box, { x0: 5, x1: 15, y0: 5, y1: 15 })).toBe(true);
    expect(overlaps(box, { x0: 10, x1: 20, y0: 0, y1: 10 })).toBe(false);
  });
});
