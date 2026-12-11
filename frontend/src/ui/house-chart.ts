/**
 * The day chart of the overview: for every shown room its setpoint (thick; dashed where it was
 * set by hand), its measured temperature (thin) and, as a background tinted in the room's
 * colour, when it heated (rooms heating at once share the height). Until "now" the setpoint is
 * what the devices had; afterwards the plan.
 */

import {
  css,
  html,
  LitElement,
  nothing,
  svg,
  type SVGTemplateResult,
  type TemplateResult,
} from "lit";
import { property, state } from "lit/decorators.js";

import { formatMinute, formatTenths } from "../core/format";
import { linearScale, type Scale } from "../core/geometry";
import {
  type DisplaySegment,
  heatingBands,
  type Interval,
  type Reading,
  type StackedLine,
  type StackedSegment,
  stackSegments,
  stepAt,
  timeTicks,
} from "../core/history";
import { localDateOf, type Zone } from "../core/zoned";
import type { Strings } from "../i18n";
import { dateLabel, tickLabel, tooltipLeft } from "./axis";
import { watchWidth } from "./resize";
import { tokens } from "./styles";
import { define } from "./define";

export interface HouseRow {
  readonly key: string;
  readonly name: string;
  readonly color: string;
  readonly segments: readonly DisplaySegment[];
  readonly heating: readonly Interval[];
  readonly measured: readonly Reading[];
}

const NARROW = 520;
/** Width of a setpoint line, and the gap between lines with the same value. */
const LINE_WIDTH = 3;

interface Layout {
  readonly width: number;
  readonly narrow: boolean;
  readonly labelWidth: number;
  readonly right: number;
  readonly x: Scale;
}

export class HouseChart extends LitElement {
  @property({ attribute: false }) rows: readonly HouseRow[] = [];
  @property({ attribute: false }) strings!: Strings;
  @property({ attribute: false }) tz!: Zone;
  @property({ type: Number }) start = 0;
  @property({ type: Number }) end = 0;
  @property({ type: Number }) now = 0;
  /** Measurements are drawn up to here: the server's "now", or the end of a past day. */
  @property({ type: Number }) dataEnd = 0;
  @property() locale = "en";
  @property({ type: Boolean }) hour12 = false;

  @state() private width = 600;
  @state() private pointer: number | null = null;
  /** The tooltip was opened by a touch; it stays until dismissed. */
  @state() private touched = false;
  #observer: ResizeObserver | undefined;
  /** The stacked lines of the last `rows`: moving the pointer redraws, it does not restack. */
  #stacked: { rows: readonly HouseRow[]; lines: StackedLine<HouseRow>[] } | undefined;

  static override styles = [
    tokens,
    css`
      :host {
        display: block;
        position: relative;
        min-width: 0;
      }
      svg {
        display: block;
        width: 100%;
        height: auto;
        user-select: none;
        -webkit-user-select: none;
        touch-action: pan-y;
      }
      .ax {
        fill: var(--tp-muted);
        font-size: 11px;
        font-variant-numeric: tabular-nums;
      }
      .ax.b {
        fill: var(--tp-ink);
        font-weight: 600;
      }
      .grid {
        stroke: var(--tp-line);
        stroke-width: 1;
      }
      .now {
        stroke: var(--tp-now);
        stroke-width: 1.5;
        stroke-dasharray: 3 3;
      }
      .now-t {
        fill: var(--tp-now);
        font-size: 11px;
        font-weight: 600;
      }
      /* Opened by a touch: tapping the tooltip closes it. */
      .tip.touch {
        pointer-events: auto;
        cursor: pointer;
      }
      .glow {
        opacity: 0.16;
        pointer-events: none;
      }
      .tip {
        position: absolute;
        top: 8px;
        pointer-events: none;
        background: var(--tp-surface);
        border: 1px solid var(--tp-line);
        border-radius: 10px;
        padding: 8px 10px;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);
        font-size: 12.5px;
        display: grid;
        gap: 3px;
        min-width: 150px;
        z-index: 2;
      }
      .tip .t {
        font-weight: 600;
        margin-bottom: 2px;
      }
      .tip .r {
        display: flex;
        justify-content: space-between;
        gap: 14px;
      }
      .tip .n {
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--tp-muted);
      }
      .tip .v {
        font-variant-numeric: tabular-nums;
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        display: inline-block;
      }
      .tip .mv {
        margin-left: 8px;
        color: var(--tp-muted);
        font-weight: 400;
      }
      .hm {
        display: inline-block;
        width: 8px;
        height: 8px;
        border-radius: 2px;
        background: var(--tp-line);
        margin-left: 8px;
      }
      .hm.on {
        background: var(--tp-heat);
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    this.#observer = watchWidth(
      this,
      () => this.width,
      (width) => {
        this.width = width;
      },
    );
    // A touch outside the chart closes a tooltip opened by touch.
    document.addEventListener("pointerdown", this.#onOutside, true);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#observer?.disconnect();
    document.removeEventListener("pointerdown", this.#onOutside, true);
  }

  #layout(): Layout {
    const width = Math.max(280, this.width);
    const narrow = width < NARROW;
    // Only the temperature labels sit left of the plot now; rooms are named in the legend.
    const labelWidth = 34;
    const right = 14;
    const x = linearScale(this.start, this.end, labelWidth, width - right);
    return { width, narrow, labelWidth, right, x };
  }

  protected override render(): TemplateResult {
    const layout = this.#layout();
    return html`${this.#lines(layout)}${this.#tooltip(layout)}`;
  }

  #axis(
    x: Scale,
    top: number,
    bottom: number,
    height: number,
    narrow: boolean,
  ): SVGTemplateResult[] {
    const stepHours = narrow ? 6 : 3;
    const ticks = timeTicks(this.start, this.end, this.tz, stepHours);
    const spacing = x(this.start + stepHours * 3_600_000) - x(this.start);
    return ticks.map((tick, i) => {
      const anchor =
        i === 0 && tick.at <= this.start ? "start" : tick.at >= this.end ? "end" : "middle";
      return svg`<line class="grid" x1=${x(tick.at)} x2=${x(tick.at)} y1=${top} y2=${bottom}></line>
        <text class="ax" x=${x(tick.at)} y=${height - 6} text-anchor=${anchor}>${tickLabel(tick.minute, this.locale, this.hour12, spacing < 72)}</text>`;
    });
  }

  #future(
    x: Scale,
    top: number,
    bottom: number,
    fillStyle: string,
  ): SVGTemplateResult | typeof nothing {
    if (this.now >= this.end) {
      return nothing;
    }
    const from = Math.max(this.start, this.now);
    return svg`<rect x=${x(from)} y=${top} width=${x(this.end) - x(from)} height=${bottom - top}
      style=${fillStyle} pointer-events="none"></rect>`;
  }

  #nowLine(
    x: Scale,
    top: number,
    bottom: number,
    width: number,
  ): SVGTemplateResult | typeof nothing {
    if (this.now < this.start || this.now >= this.end) {
      return nothing;
    }
    const nx = x(this.now);
    const right = nx > width - 80;
    return svg`<line class="now" x1=${nx} x2=${nx} y1=${top - 4} y2=${bottom}></line>
      <text class="now-t" x=${nx + (right ? -5 : 5)} y=${top - 6} text-anchor=${right ? "end" : "start"}>${this.strings.overview.now}</text>`;
  }

  #lines(layout: Layout): TemplateResult {
    const { width, narrow, labelWidth, right, x } = layout;
    const top = 18;
    const bottom = narrow ? 210 : 260;
    const height = bottom + 22;
    const values = this.rows.flatMap((r) => [
      ...r.segments.flatMap((s) => (s.tenths === null ? [] : [s.tenths])),
      ...r.measured.flatMap(([, v]) => (v === null ? [] : [v])),
    ]);
    const low = values.length > 0 ? Math.floor(Math.min(...values) / 10) * 10 - 10 : 140;
    const high = values.length > 0 ? Math.ceil(Math.max(...values) / 10) * 10 + 10 : 240;
    const y = linearScale(low, high, bottom, top);
    const step = high - low > 80 ? 20 : 10;
    const valueTicks: number[] = [];
    for (let v = low; v <= high; v += step) {
      valueTicks.push(v);
    }
    return html`<svg
      viewBox="0 0 ${width} ${height}"
      width=${width}
      height=${height}
      role="img"
      aria-label=${this.strings.overview.chart_label}
      @pointermove=${this.#onPointer}
      @pointerdown=${this.#onPointerDown}
      @pointerleave=${this.#onLeave}
    >
      ${heatingBands(this.rows).flatMap((band) => {
        // Rooms heating at once share the height of the chart, one band each.
        const share = (bottom - top) / band.rows.length;
        return band.rows.map(
          (row, i) => svg`<rect class="glow" x=${x(band.start)} y=${top + i * share}
            width=${Math.max(1, x(band.end) - x(band.start))} height=${share}
            style="fill:${row.color}"></rect>`,
        );
      })}
      ${this.#future(x, top, bottom, "fill:var(--tp-surface-2);opacity:.6")}
      ${valueTicks.map(
        (
          v,
        ) => svg`<line class="grid" x1=${labelWidth} x2=${width - right} y1=${y(v)} y2=${y(v)}></line>
          <text class="ax" x=${labelWidth - 6} y=${y(v) + 4} text-anchor="end">${v / 10}°</text>`,
      )}
      ${this.#axis(x, top, bottom, height, narrow)}
      ${this.rows.map(
        (
          row,
        ) => svg`<path class="measured" d=${measuredPath(row.measured, Math.min(this.end, this.dataEnd), x, y)}
            fill="none" style="stroke:${row.color}" stroke-width="1.2" stroke-linejoin="round"></path>`,
      )}
      ${this.#stackedLines().map(({ row, segments }) => {
        // Equal setpoints lie next to each other, a line apart: the lowest mean at the bottom,
        // the highest on top (drawn last). A line that meets no other lies on its value.
        const at = (tenths: number, shift: number) => y(tenths) - shift * LINE_WIDTH;
        return svg`<path class="setpoint" data-key=${row.key} d=${linePath(segments, x, at)} fill="none"
            style="stroke:${row.color}" stroke-width=${LINE_WIDTH} stroke-linejoin="round"></path>
          ${segments.flatMap((s) =>
            s.manual && s.tenths !== null
              ? [
                  svg`<line x1=${x(s.start)} x2=${x(s.end)} y1=${at(s.tenths, s.shift)} y2=${at(s.tenths, s.shift)}
                style="stroke:var(--tp-surface)" stroke-width="1.6" stroke-dasharray="4 4"></line>`,
                ]
              : [],
          )}`;
      })}
      ${this.#nowLine(x, top, bottom, width)} ${this.#cross(x, top, bottom)}
    </svg>`;
  }

  #cross(x: Scale, top: number, bottom: number): SVGTemplateResult | typeof nothing {
    if (this.pointer === null) {
      return nothing;
    }
    return svg`<line x1=${x(this.pointer)} x2=${x(this.pointer)} y1=${top} y2=${bottom}
      style="stroke:var(--tp-ink);opacity:.35;pointer-events:none"></line>`;
  }

  #tooltip(layout: Layout): TemplateResult | typeof nothing {
    const at = this.pointer;
    if (at === null) {
      return nothing;
    }
    const planned = at >= this.now;
    const wall = this.tz.wallMs(at);
    const date = localDateOf(at, this.tz);
    const minute = Math.floor((wall - Date.UTC(date.year, date.month - 1, date.day)) / 60_000);
    const header = `${dateLabel(date, this.strings)}, ${formatMinute(minute, this.locale, this.hour12)}${
      planned ? ` · ${this.strings.overview.tip_plan}` : ""
    }`;
    const scale = this.getBoundingClientRect().width / layout.width;
    const left = tooltipLeft(layout.x(at) * scale, 190, this.getBoundingClientRect().width);
    // Not a live region: it follows the pointer, and the room chips and the table carry the values.
    return html`<div
      class="tip ${this.touched ? "touch" : ""}"
      style="left:${left}px"
      aria-hidden="true"
      @pointerdown=${this.#close}
    >
      <div class="t">${header}</div>
      ${this.rows.map((row) => {
        const segment = row.segments.find((s) => s.start <= at && at < s.end);
        const heating = row.heating.some(([a, b]) => a <= at && at < b);
        const measured = at < this.dataEnd ? stepAt(row.measured, at) : null;
        return html`<div class="r">
          <span class="n"><i class="dot" style="background:${row.color}"></i>${row.name}</span>
          <span class="v"
            >${segment?.manual ? `${this.strings.overview.tip_manual} ` : ""}${
              segment === undefined || segment.tenths === null
                ? "—"
                : formatTenths(segment.tenths, this.locale)
            }${
              measured === null
                ? nothing
                : html` <span class="mv" title=${this.strings.overview.tip_measured}
                    >${formatTenths(measured, this.locale)}</span
                  >`
            }${
              planned
                ? nothing
                : html`<i
                    class="hm ${heating ? "on" : ""}"
                    title=${heating ? this.strings.overview.heating_on : this.strings.overview.heating_off}
                  ></i>`
            }</span
          >
        </div>`;
      })}
    </div>`;
  }

  #instantAt(event: PointerEvent): number | null {
    const svgElement = event.currentTarget as SVGSVGElement;
    const rect = svgElement.getBoundingClientRect();
    const layout = this.#layout();
    const px = ((event.clientX - rect.left) * layout.width) / rect.width;
    if (px < layout.labelWidth || px > layout.width - layout.right) {
      return null;
    }
    const at = layout.x.invert(px);
    return Math.min(this.end - 1, Math.max(this.start, at));
  }

  #stackedLines(): StackedLine<HouseRow>[] {
    if (this.#stacked?.rows !== this.rows) {
      this.#stacked = { rows: this.rows, lines: stackSegments(this.rows) };
    }
    return this.#stacked.lines;
  }

  #onPointer = (event: PointerEvent): void => {
    this.pointer = this.#instantAt(event);
  };

  #onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType !== "mouse") {
      this.pointer = this.#instantAt(event);
      this.touched = this.pointer !== null;
    }
  };

  #onOutside = (event: PointerEvent): void => {
    if (this.pointer !== null && !event.composedPath().includes(this)) {
      this.#close();
    }
  };

  #close = (): void => {
    this.pointer = null;
    this.touched = false;
  };

  #onLeave = (event: PointerEvent): void => {
    if (event.pointerType === "mouse") {
      this.pointer = null;
    }
  };
}

/** Measured temperature: straight lines between readings, held until the next one or `until`. */
function measuredPath(readings: readonly Reading[], until: number, x: Scale, y: Scale): string {
  let path = "";
  let last: number | null = null;
  for (const [at, value] of readings) {
    if (value === null) {
      if (last !== null) {
        path += `H${round(x(at))}`;
      }
      last = null;
      continue;
    }
    path += `${last === null ? "M" : "L"}${round(x(at))},${round(y(value))}`;
    last = at;
  }
  if (last !== null && until > last) {
    path += `H${round(x(until))}`;
  }
  return path;
}

/** A step path that breaks where the value is unknown. */
function linePath(
  segments: readonly StackedSegment[],
  x: Scale,
  y: (tenths: number, shift: number) => number,
): string {
  let path = "";
  let open = false;
  for (const s of segments) {
    if (s.tenths === null) {
      open = false;
      continue;
    }
    const level = round(y(s.tenths, s.shift));
    path += open ? `V${level}` : `M${round(x(s.start))},${level}`;
    path += `H${round(x(s.end))}`;
    open = true;
  }
  return path;
}

function round(value: number): string {
  return String(Math.round(value * 10) / 10);
}

define("termoplan-house-chart", HouseChart);

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-house-chart": HouseChart;
  }
}
