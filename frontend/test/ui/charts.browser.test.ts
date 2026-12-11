/** The chart components on their own: pointer, keyboard and the edge cases of their drawing. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../harness/ha-stub";
import { stackSegments } from "../../src/core/history";
import type { Day, Week } from "../../src/core/schedule";
import { zone } from "../../src/core/zoned";
import { stringsFor } from "../../src/i18n";
import "../../src/ui/day-chart";
import type { DayChart } from "../../src/ui/day-chart";
import "../../src/ui/house-chart";
import type { HouseChart, HouseRow } from "../../src/ui/house-chart";
import { watchWidth } from "../../src/ui/resize";
import "../../src/ui/week-strip";
import type { WeekStrip } from "../../src/ui/week-strip";
import { applyTheme } from "../harness/ha-stub";

// Spies that call through: the chart behaves as usual, and its calls can be counted.
vi.mock("../../src/core/history", { spy: true });

const pl = stringsFor("pl");
const H = 3_600_000;
// Monday 2027-01-04 in Warsaw, 00:00 to 24:00.
const START = Date.UTC(2027, 0, 3, 23, 0);
const END = START + 24 * H;
const DAY: Day = [
  { minute: 0, tenths: 180 },
  { minute: 360, tenths: 210 },
];
const mounted: HTMLElement[] = [];

beforeEach(() => {
  applyTheme("light");
});

afterEach(() => {
  for (const element of mounted.splice(0)) {
    element.remove();
  }
});

function place<T extends HTMLElement>(element: T, width = 700): T {
  element.style.display = "block";
  element.style.width = `${String(width)}px`;
  document.body.append(element);
  mounted.push(element);
  return element;
}

async function frames(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error("missing");
  }
  return value;
}

describe("day chart", () => {
  async function dayChart(options: Partial<DayChart> = {}) {
    const chart = document.createElement("termoplan-day-chart");
    Object.assign(chart, {
      day: DAY,
      range: { low: 100, high: 260 },
      strings: pl,
      locale: "pl",
      ...options,
    });
    place(chart);
    await chart.updateComplete;
    await frames();
    await chart.updateComplete;
    const events: [string, unknown][] = [];
    for (const type of ["tp-select", "tp-move", "tp-commit", "tp-add", "tp-nudge", "tp-remove"]) {
      chart.addEventListener(type, (event) => {
        events.push([type, (event as CustomEvent).detail]);
      });
    }
    const root = must(chart.shadowRoot);
    return { chart, root, events, svg: must(root.querySelector("svg")) };
  }

  const pointer = { pointerId: 1, bubbles: true, composed: true, button: 0 };

  it("puts the now label left of the line near the end of the day", async () => {
    const { root } = await dayChart({ nowMinute: 1430 });
    expect(root.querySelector(".now-t")?.getAttribute("text-anchor")).toBe("end");
  });

  it("selects on a press, but drags only points with the main button while editable", async () => {
    const { root, svg, events } = await dayChart();
    svg.dispatchEvent(new PointerEvent("pointerdown", pointer));
    const point = must(root.querySelectorAll(".pt")[1]?.querySelector("circle"));
    point.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, button: 2 }));
    svg.dispatchEvent(new PointerEvent("pointermove", pointer));
    expect(events).toEqual([
      ["tp-select", { index: null }],
      ["tp-select", { index: 1 }],
    ]);
  });

  it("follows only the pointer that started the drag", async () => {
    const { root, svg, events } = await dayChart();
    must(root.querySelectorAll(".pt")[1]?.querySelector("circle")).dispatchEvent(
      new PointerEvent("pointerdown", pointer),
    );
    svg.dispatchEvent(new PointerEvent("pointermove", { ...pointer, pointerId: 7 }));
    svg.dispatchEvent(new PointerEvent("pointerup", { ...pointer, pointerId: 7 }));
    expect(events.map(([type]) => type)).toEqual(["tp-select"]);
    svg.dispatchEvent(new PointerEvent("pointermove", pointer));
    svg.dispatchEvent(new PointerEvent("pointerup", pointer));
    expect(events.map(([type]) => type)).toEqual(["tp-select", "tp-move", "tp-commit"]);
  });

  it("is read only: no dragging, adding or keyboard edits", async () => {
    const { root, svg, events } = await dayChart({ readonly: true });
    const point = must(root.querySelectorAll<SVGGElement>(".pt")[1]);
    point.dispatchEvent(new PointerEvent("pointerdown", pointer));
    svg.dispatchEvent(new PointerEvent("pointermove", pointer));
    svg.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    point.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(events).toEqual([["tp-select", { index: 1 }]]);
  });

  it("adds no point when a point is double-clicked", async () => {
    const { root, events } = await dayChart();
    must(root.querySelectorAll(".pt")[1]?.querySelector("circle")).dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, composed: true }),
    );
    expect(events).toEqual([]);
  });

  it("selects a point on focus unless it is selected already", async () => {
    const { root, events } = await dayChart({ selected: 1 });
    const points = root.querySelectorAll<SVGGElement>(".pt");
    must(points[1]).dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    must(points[0]).dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(events).toEqual([["tp-select", { index: 0 }]]);
  });

  it("ignores keys outside points, other keys and deleting the first point", async () => {
    const { root, svg, events } = await dayChart();
    const key = (target: Element, k: string) => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    };
    key(svg, "ArrowUp");
    key(must(root.querySelectorAll(".pt")[0]), "Delete");
    key(must(root.querySelectorAll(".pt")[1]), "a");
    key(must(root.querySelectorAll(".pt")[1]), "Backspace");
    expect(events).toEqual([["tp-remove", { index: 1 }]]);
  });
});

describe("week strip", () => {
  async function strip(now: WeekStrip["now"]) {
    const element = document.createElement("termoplan-week-strip");
    const week: Week = [DAY, DAY, DAY, DAY, DAY, DAY, DAY];
    Object.assign(element, { week, strings: pl, now });
    place(element);
    await element.updateComplete;
    const days: unknown[] = [];
    element.addEventListener("tp-day", (event) => {
      days.push((event as CustomEvent<{ day: number }>).detail.day);
    });
    return { root: must(element.shadowRoot), days };
  }

  it("chooses a day with Enter or Space, not other keys, and only on a row", async () => {
    const { root, days } = await strip(null);
    const rows = root.querySelectorAll(".row");
    must(rows[2]).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    must(rows[3]).dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    must(rows[4]).dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    must(root.querySelector("svg")).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(days).toEqual([2, 3]);
  });

  it("draws no now line without a now", async () => {
    const { root } = await strip(null);
    expect(root.querySelectorAll("line")).toHaveLength(0);
  });
});

describe("day chart of the overview", () => {
  const row = (extra: Partial<HouseRow>): HouseRow => ({
    key: "a",
    name: "A",
    color: "#2196f3",
    segments: [],
    heating: [],
    measured: [],
    ...extra,
  });

  async function houseChart(rows: HouseRow[], now: number, dataEnd = now) {
    const chart = document.createElement("termoplan-house-chart");
    Object.assign(chart, {
      rows,
      strings: pl,
      tz: zone("Europe/Warsaw"),
      start: START,
      end: END,
      now,
      dataEnd,
      locale: "pl",
    });
    place(chart, 800);
    await chart.updateComplete;
    await frames();
    await chart.updateComplete;
    return {
      chart,
      root: must(chart.shadowRoot),
      svg: must(chart.shadowRoot?.querySelector("svg")),
    };
  }

  async function point(chart: HouseChart, svg: SVGSVGElement, hour: number, type = "mouse") {
    const rect = svg.getBoundingClientRect();
    const width = svg.viewBox.baseVal.width;
    const px = 34 + (hour / 24) * (width - 34 - 14);
    svg.dispatchEvent(
      new PointerEvent(type === "mouse" ? "pointermove" : "pointerdown", {
        clientX: rect.left + (px * rect.width) / width,
        clientY: rect.top + 40,
        pointerType: type,
        bubbles: true,
      }),
    );
    await chart.updateComplete;
    return chart.shadowRoot?.querySelector(".tip")?.textContent.replace(/\s+/g, " ").trim();
  }

  it("draws an empty day on a default scale", async () => {
    const { root } = await houseChart([], END + H);
    const labels = [...root.querySelectorAll("text.ax")].map((t) => t.textContent);
    expect(labels).toContain("14°");
    expect(labels).toContain("24°");
    expect(root.querySelector(".now-t")).toBeNull();
  });

  it("uses wider steps for a wide range and leaves gaps where nothing is known", async () => {
    const { root } = await houseChart(
      [
        row({
          segments: [
            { start: START, end: START + 6 * H, tenths: null, manual: false, planned: false },
            { start: START + 6 * H, end: END, tenths: 300, manual: false, planned: false },
          ],
          measured: [
            [START, null],
            [START + 1 * H, 100],
          ],
        }),
      ],
      END + H,
    );
    const labels = [...root.querySelectorAll("text.ax")].map((t) => t.textContent);
    // 10–30 °C plus a margin, in steps of two degrees.
    expect(labels).toContain("9°");
    expect(labels).toContain("31°");
    expect(labels).not.toContain("10°");
    expect(root.querySelector("path.setpoint")?.getAttribute("d")).toMatch(/^M/);
  });

  it("puts the now label left of the line late in the day", async () => {
    const { root } = await houseChart([row({})], START + 23.5 * H);
    expect(root.querySelector(".now-t")?.getAttribute("text-anchor")).toBe("end");
  });

  it("shows values at the pointer: history before now, the plan after", async () => {
    const segments = [
      { start: START, end: START + 10 * H, tenths: 210, manual: false, planned: false },
      { start: START + 10 * H, end: END, tenths: 180, manual: false, planned: true },
    ];
    const { chart, svg } = await houseChart(
      [
        row({
          segments,
          measured: [[START, 195]],
          heating: [[START + 1 * H, START + 2 * H]],
        }),
        row({ key: "b", name: "B", segments: [] }),
      ],
      START + 10 * H,
    );

    expect(await point(chart, svg, 1.5)).toBe("pn 4.01, 01:30 A 21,0° 19,5° B —");
    expect(await point(chart, svg, 12)).toBe("pn 4.01, 12:00 · plan A 18,0° B —");
    // Outside the plot nothing is shown; a touch shows it, leaving keeps it for a touch.
    expect(await point(chart, svg, -1)).toBeUndefined();
    expect(await point(chart, svg, 3, "touch")).toContain("03:00");
    svg.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "touch" }));
    await chart.updateComplete;
    expect(chart.shadowRoot?.querySelector(".tip")).not.toBeNull();
    svg.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "mouse", bubbles: true }));
    svg.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    await chart.updateComplete;
    expect(chart.shadowRoot?.querySelector(".tip")).toBeNull();
  });
});

describe("day chart of the overview: stacking and touch", () => {
  const flat = (tenths: number, until = END) => ({
    start: START,
    end: until,
    tenths,
    manual: false,
    planned: false,
  });

  async function chart(rows: HouseRow[]) {
    const element = document.createElement("termoplan-house-chart");
    Object.assign(element, {
      rows,
      strings: pl,
      tz: zone("Europe/Warsaw"),
      start: START,
      end: END,
      now: START + 10 * H,
      dataEnd: START + 10 * H,
      locale: "pl",
    });
    place(element, 800);
    await element.updateComplete;
    await frames();
    await element.updateComplete;
    return {
      element,
      root: must(element.shadowRoot),
      svg: must(element.shadowRoot?.querySelector("svg")),
    };
  }

  const row = (key: string, segments: HouseRow["segments"]): HouseRow => ({
    key,
    name: key,
    color: "#2196f3",
    segments,
    heating: [],
    measured: [],
  });

  it("stacks equal setpoints by the day's mean, the warmest on top and drawn last", async () => {
    // At 00:00 all are at 18 °C; "warm" rises later, so its mean is the highest.
    const { root } = await chart([
      row("warm", [flat(180, START + 5 * H), { ...flat(220), start: START + 5 * H }]),
      row("cool", [flat(180)]),
      row("mid", [flat(180, START + 5 * H), { ...flat(200), start: START + 5 * H }]),
    ]);
    const paths = [...root.querySelectorAll<SVGPathElement>("path.setpoint")];
    expect(paths.map((p) => p.dataset["key"])).toEqual(["cool", "mid", "warm"]);
    const startY = (p: SVGPathElement) =>
      Number(/^M[\d.]+,([\d.]+)/.exec(p.getAttribute("d") ?? "")?.[1]);
    const [cool, mid, warm] = paths.map(startY);
    expect(cool).toBeGreaterThan(mid ?? 0);
    expect(mid).toBeGreaterThan(warm ?? 0);
    // After 05:00 "warm" and "mid" never meet another line, so they lie exactly on their values;
    // "cool" keeps the place it had among the three for as long as it stays at 18 °C.
    const gridY = (label: string) =>
      Number(
        [...root.querySelectorAll<SVGTextElement>("text.ax")]
          .find((text) => text.textContent === label)
          ?.getAttribute("y"),
      ) - 4;
    const lastLevel = (p: SVGPathElement | undefined) =>
      Number(/[V,]([\d.]+)H[\d.]+$/.exec(p?.getAttribute("d") ?? "")?.[1]);
    expect(lastLevel(paths[2])).toBeCloseTo(gridY("22°"), 0);
    expect(lastLevel(paths[1])).toBeCloseTo(gridY("20°"), 0);
    // One straight line: no step where the others leave.
    expect(paths[0]?.getAttribute("d")).toMatch(/^M[\d.]+,[\d.]+H[\d.]+$/);
    expect(cool).toBeCloseTo(gridY("18°") + 3, 0);
  });

  it("stacks the lines again only when the rows change, not on every pointer move", async () => {
    const rows = [row("a", [flat(200)]), row("b", [flat(200)])];
    const { element, svg } = await chart(rows);
    const stacked = vi.mocked(stackSegments);
    stacked.mockClear();
    const rect = svg.getBoundingClientRect();
    svg.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + 40,
        bubbles: true,
      }),
    );
    await element.updateComplete;
    expect(element.shadowRoot?.querySelector(".tip")).not.toBeNull();
    expect(stacked).not.toHaveBeenCalled();

    element.rows = [...rows];
    await element.updateComplete;
    expect(stacked).toHaveBeenCalledTimes(1);
  });

  it("closes a tooltip opened by touch when it or anything outside is tapped", async () => {
    const { element, root, svg } = await chart([row("a", [flat(200)])]);
    const touch = async () => {
      const rect = svg.getBoundingClientRect();
      svg.dispatchEvent(
        new PointerEvent("pointerdown", {
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + 40,
          pointerType: "touch",
          bubbles: true,
        }),
      );
      await element.updateComplete;
    };
    await touch();
    const tip = must(root.querySelector<HTMLElement>(".tip.touch"));
    tip.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await element.updateComplete;
    expect(root.querySelector(".tip")).toBeNull();

    await touch();
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await element.updateComplete;
    expect(root.querySelector(".tip")).toBeNull();

    // With nothing open, a tap elsewhere changes nothing; a tap beside the plot closes it.
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await touch();
    svg.dispatchEvent(
      new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true, composed: true }),
    );
    await element.updateComplete;
    expect(root.querySelector(".tip")).toBeNull();
  });
});

describe("watchWidth", () => {
  it("applies only new, visible widths", async () => {
    const element = place(document.createElement("div"), 300);
    let current = 300;
    const applied: number[] = [];
    const observer = watchWidth(
      element,
      () => current,
      (width) => {
        applied.push(width);
        current = width;
      },
    );
    await frames();
    element.style.width = "0";
    await frames();
    element.style.width = "420px";
    await frames();
    observer.disconnect();
    expect(applied).toEqual([420]);
  });
});
