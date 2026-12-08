/**
 * The whole-house chart: every room's setpoint over one day (lines or a heat map) and when each
 * room heated, on one time axis. Until "now" the setpoint is what the devices had; afterwards
 * the plan.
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

import { temperatureColor } from "../core/colors";
import { formatMinute, formatTenths } from "../core/format";
import { linearScale, type Scale } from "../core/geometry";
import { type DisplaySegment, type Interval, timeTicks } from "../core/history";
import { localDateOf, type Zone } from "../core/zoned";
import { fill, type Strings } from "../i18n";
import { dateLabel, tickLabel, tooltipLeft } from "./axis";
import { tokens } from "./styles";

export interface HouseRow {
  readonly key: string;
  readonly name: string;
  readonly color: string;
  readonly segments: readonly DisplaySegment[];
  readonly heating: readonly Interval[];
  readonly heatedMinutes: number;
}

declare global {
  interface HTMLElementEventMap {
    "tp-room": CustomEvent<{ key: string }>;
  }
}

const NARROW = 520;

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
  @property() mode: "lines" | "heatmap" = "lines";
  @property() locale = "en";
  @property({ type: Boolean }) hour12 = false;

  @state() private width = 600;
  @state() private pointer: number | null = null;
  #observer: ResizeObserver | undefined;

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
      .row {
        cursor: pointer;
        outline: none;
      }
      .row:hover .name,
      .row:focus-visible .name {
        text-decoration: underline;
      }
      .name {
        fill: var(--tp-ink);
        font-size: 12px;
        font-weight: 500;
      }
      .val {
        fill: var(--tp-ink);
        stroke: var(--tp-surface);
        stroke-width: 3px;
        paint-order: stroke;
        font-size: 11px;
        font-weight: 500;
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
    this.#observer = new ResizeObserver((entries) => {
      const width = Math.round(entries[0]?.contentRect.width ?? 0);
      if (width > 0 && width !== this.width) {
        requestAnimationFrame(() => {
          this.width = width;
        });
      }
    });
    this.#observer.observe(this);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#observer?.disconnect();
  }

  #layout(): Layout {
    const width = Math.max(280, this.width);
    const narrow = width < NARROW;
    const labelWidth = narrow ? 100 : 156;
    const right = this.mode === "lines" ? 14 : 6;
    const x = linearScale(this.start, this.end, labelWidth, width - right);
    return { width, narrow, labelWidth, right, x };
  }

  protected override render(): TemplateResult {
    const layout = this.#layout();
    const body = this.mode === "lines" ? this.#lines(layout) : this.#heatmap(layout);
    return html`${body}${this.#tooltip(layout)}`;
  }

  #axis(
    x: Scale,
    top: number,
    bottom: number,
    height: number,
    narrow: boolean,
  ): SVGTemplateResult[] {
    const ticks = timeTicks(this.start, this.end, this.tz, narrow ? 6 : 3);
    const [first, second] = ticks;
    const spacing = first && second ? x(second.at) - x(first.at) : Number.POSITIVE_INFINITY;
    return ticks.map((tick, i) => {
      const anchor =
        i === 0 && tick.at <= this.start ? "start" : tick.at >= this.end ? "end" : "middle";
      return svg`<line class="grid" x1=${x(tick.at)} x2=${x(tick.at)} y1=${top} y2=${bottom}></line>
        <text class="ax" x=${x(tick.at)} y=${height - 6} text-anchor=${anchor}>${tickLabel(
          { ...tick, midnight: false },
          this.strings,
          this.locale,
          this.hour12,
          spacing < 72,
        )}</text>`;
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

  #rowLabel(
    row: HouseRow,
    y: number,
    labelWidth: number,
    extra: SVGTemplateResult | typeof nothing,
    textX = 0,
  ): SVGTemplateResult {
    return svg`<g class="row" data-key=${row.key} role="button" tabindex="0"
        aria-label=${fill(this.strings.overview.open_room, { room: row.name })}
        @click=${() => {
          this.#open(row.key);
        }}
        @keydown=${(e: KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            this.#open(row.key);
          }
        }}>
      <rect x="0" y=${y - 13} width=${labelWidth - 8} height="18" fill="transparent"></rect>
      <text class="name" x=${textX} y=${y}>${truncate(row.name, labelWidth - textX)}</text>
      ${extra}
    </g>`;
  }

  #lines(layout: Layout): TemplateResult {
    const { width, narrow, labelWidth, right, x } = layout;
    const top = 18;
    const chartBottom = narrow ? 190 : 230;
    const values = this.rows.flatMap((r) =>
      r.segments.flatMap((s) => (s.tenths === null ? [] : [s.tenths])),
    );
    const low = values.length > 0 ? Math.floor(Math.min(...values) / 10) * 10 - 10 : 140;
    const high = values.length > 0 ? Math.ceil(Math.max(...values) / 10) * 10 + 10 : 240;
    const y = linearScale(low, high, chartBottom, top);
    const step = high - low > 80 ? 20 : 10;
    const laneHeight = 10;
    const laneGap = 7;
    const lanesTop = chartBottom + 28;
    const bottom = lanesTop + Math.max(1, this.rows.length) * (laneHeight + laneGap) - laneGap;
    const height = bottom + 22;
    const valueTicks: number[] = [];
    for (let v = low; v <= high; v += step) {
      valueTicks.push(v);
    }
    const count = this.rows.length;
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
      ${this.#future(x, top, bottom, "fill:var(--tp-surface-2);opacity:.6")}
      ${valueTicks.map(
        (
          v,
        ) => svg`<line class="grid" x1=${labelWidth} x2=${width - right} y1=${y(v)} y2=${y(v)}></line>
          <text class="ax" x=${labelWidth - 7} y=${y(v) + 4} text-anchor="end">${v / 10}°</text>`,
      )}
      ${this.#axis(x, top, bottom, height, narrow)}
      <text class="ax b" x="0" y=${top + 4}>${this.strings.overview.setpoint_axis}</text>
      <text class="ax b" x="0" y=${lanesTop - 9}>${this.strings.overview.heating_axis}</text>
      ${this.rows.map((row, n) => {
        const offset = (n - (count - 1) / 2) * 1.4;
        return svg`<path d=${linePath(row.segments, x, (v) => y(v) + offset)} fill="none"
            style="stroke:${row.color}" stroke-width="2.2" stroke-linejoin="round"></path>
          ${row.segments
            .filter((s) => s.manual && s.tenths !== null)
            .map(
              (
                s,
              ) => svg`<line x1=${x(s.start)} x2=${x(s.end)} y1=${y(s.tenths ?? 0) + offset} y2=${y(s.tenths ?? 0) + offset}
                style="stroke:var(--tp-surface)" stroke-width="1.4" stroke-dasharray="3 3"></line>`,
            )}`;
      })}
      ${this.rows.map((row, n) => {
        const laneY = lanesTop + n * (laneHeight + laneGap);
        const hours = svg`<text class="ax" x=${labelWidth - 10} y=${laneY + 9} text-anchor="end">${fill(
          this.strings.overview.hours,
          { hours: formatHours(row.heatedMinutes, this.locale) },
        )}</text>`;
        return svg`${this.#rowLabel(row, laneY + 9, narrow ? labelWidth : labelWidth - 48, narrow ? nothing : hours)}
          <rect x=${x(this.start)} y=${laneY} width=${x(this.end) - x(this.start)} height=${laneHeight} rx="2"
            style="fill:var(--tp-surface-2)"></rect>
          ${row.heating.map(
            ([
              a,
              b,
            ]) => svg`<rect x=${x(a)} y=${laneY} width=${Math.max(1, x(b) - x(a))} height=${laneHeight}
              style="fill:${row.color}"></rect>`,
          )}`;
      })}
      ${this.#nowLine(x, top, bottom, width)} ${this.#cross(x, top, bottom)}
    </svg>`;
  }

  #heatmap(layout: Layout): TemplateResult {
    const { width, narrow, labelWidth, x } = layout;
    const top = 18;
    const rowHeight = narrow ? 36 : 40;
    const barHeight = rowHeight - 12;
    const gap = 6;
    const bottom = top + this.rows.length * (rowHeight + gap) - gap;
    const height = bottom + 22;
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
      ${this.#axis(x, top, bottom, height, narrow)}
      ${this.rows.map((row, n) => {
        const y0 = top + n * (rowHeight + gap);
        const heated = narrow
          ? nothing
          : svg`<text class="ax" x="15" y=${y0 + 29}>${fill(this.strings.overview.heated, {
              hours: formatHours(row.heatedMinutes, this.locale),
            })}</text>`;
        return svg`<circle cx="5" cy=${y0 + 10} r="4.5" style="fill:${row.color}"></circle>
          ${this.#rowLabel(row, y0 + 14, labelWidth, heated, 15)}
          ${row.segments.map((s) => {
            const w = x(s.end) - x(s.start);
            if (s.tenths === null) {
              return nothing;
            }
            const outline = s.manual
              ? ";stroke:var(--tp-ink);stroke-width:1.5;stroke-dasharray:3 2"
              : "";
            return svg`<rect x=${x(s.start)} y=${y0} width=${Math.max(0.5, w - 1)} height=${barHeight} rx="3"
                style="fill:${temperatureColor(s.tenths)}${outline}"></rect>
              ${
                w > 38
                  ? svg`<text class="val" x=${x(s.start) + w / 2} y=${y0 + barHeight / 2 + 4} text-anchor="middle">${formatTenths(
                      s.tenths,
                      this.locale,
                    ).slice(0, -1)}</text>`
                  : nothing
              }`;
          })}
          <rect x=${x(this.start)} y=${y0 + barHeight + 3} width=${x(this.end) - x(this.start)} height="5" rx="1"
            style="fill:var(--tp-surface-2)"></rect>
          ${row.heating.map(
            ([
              a,
              b,
            ]) => svg`<rect x=${x(a)} y=${y0 + barHeight + 3} width=${Math.max(1, x(b) - x(a))} height="5"
              style="fill:var(--tp-heat)"></rect>`,
          )}`;
      })}
      ${this.#future(x, top, bottom, "fill:var(--tp-surface);opacity:.35")}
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
    const scale = this.getBoundingClientRect().width / layout.width || 1;
    const left = tooltipLeft(layout.x(at) * scale, 190, this.getBoundingClientRect().width);
    return html`<div class="tip" style="left:${left}px" role="status">
      <div class="t">${header}</div>
      ${this.rows.map((row) => {
        const segment = row.segments.find((s) => s.start <= at && at < s.end);
        const heating = row.heating.some(([a, b]) => a <= at && at < b);
        return html`<div class="r">
          <span class="n"><i class="dot" style="background:${row.color}"></i>${row.name}</span>
          <span class="v"
            >${segment?.manual ? `${this.strings.overview.tip_manual} ` : ""}${
              segment === undefined || segment.tenths === null
                ? "—"
                : formatTenths(segment.tenths, this.locale)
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

  #onPointer = (event: PointerEvent): void => {
    this.pointer = this.#instantAt(event);
  };

  #onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType !== "mouse") {
      this.pointer = this.#instantAt(event);
    }
  };

  #onLeave = (event: PointerEvent): void => {
    if (event.pointerType === "mouse") {
      this.pointer = null;
    }
  };

  #open(key: string): void {
    this.dispatchEvent(new CustomEvent("tp-room", { detail: { key } }));
  }
}

/** A step path that breaks where the value is unknown. */
function linePath(
  segments: readonly DisplaySegment[],
  x: Scale,
  y: (tenths: number) => number,
): string {
  let path = "";
  let previous: number | null = null;
  for (const s of segments) {
    if (s.tenths === null) {
      previous = null;
      continue;
    }
    path +=
      previous === null ? `M${round(x(s.start))},${round(y(s.tenths))}` : `V${round(y(s.tenths))}`;
    path += `H${round(x(s.end))}`;
    previous = s.tenths;
  }
  return path;
}

function round(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function formatHours(minutes: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(minutes / 60);
}

/** Room names are shortened to fit the label column (about 7 px per character at 12 px). */
function truncate(name: string, width: number): string {
  const max = Math.max(4, Math.floor((width - 10) / 7));
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

if (!customElements.get("termoplan-house-chart")) {
  customElements.define("termoplan-house-chart", HouseChart);
}

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-house-chart": HouseChart;
  }
}
