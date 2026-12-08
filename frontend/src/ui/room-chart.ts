/**
 * One room over a range: measured temperature, the setpoint the device actually had, the plan,
 * heating periods and manual changes.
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
  type Interval,
  type PlanPiece,
  planAt,
  type Reading,
  type Step,
  stepAt,
  timeTicks,
} from "../core/history";
import { localDateOf, type Zone } from "../core/zoned";
import type { Strings } from "../i18n";
import { dateLabel, tickLabel, tooltipLeft } from "./axis";
import { tokens } from "./styles";

export interface Marker {
  readonly at: number;
  readonly label: string;
}

const NARROW = 520;
const MARGIN = { left: 38, right: 14, top: 24, bottom: 26 };

export class RoomChart extends LitElement {
  @property({ attribute: false }) strings!: Strings;
  @property({ attribute: false }) tz!: Zone;
  @property({ attribute: false }) measured: readonly Reading[] = [];
  @property({ attribute: false }) setpoint: readonly Step[] = [];
  @property({ attribute: false }) plan: readonly PlanPiece[] = [];
  @property({ attribute: false }) heating: readonly Interval[] = [];
  @property({ attribute: false }) markers: readonly Marker[] = [];
  @property({ attribute: false }) outdoor: readonly Reading[] | null = null;
  @property({ type: Number }) start = 0;
  @property({ type: Number }) end = 0;
  /** Up to when data exists (the server's "now"); the last reading holds until then. */
  @property({ type: Number }) dataEnd = 0;
  /** Hours between time ticks on a wide chart (doubled on narrow ones). */
  @property({ type: Number }) tickHours = 3;
  @property() color = "var(--blue-color)";
  @property() label = "";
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
      .marker {
        fill: var(--tp-now);
        font-size: 11px;
        font-weight: 600;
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
        min-width: 160px;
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
        color: var(--tp-muted);
      }
      .tip .v {
        font-variant-numeric: tabular-nums;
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

  #layout() {
    const width = Math.max(280, this.width);
    const narrow = width < NARROW;
    const chartBottom = narrow ? 220 : 270;
    const values = [
      ...this.measured.flatMap(([, v]) => (v === null ? [] : [v])),
      ...this.setpoint.flatMap(([, v]) => (v === null ? [] : [v])),
      ...this.plan.flatMap(([, , v]) => (v === null ? [] : [v])),
    ];
    const low = values.length > 0 ? Math.floor((Math.min(...values) - 5) / 10) * 10 : 160;
    const high = values.length > 0 ? Math.ceil((Math.max(...values) + 5) / 10) * 10 : 240;
    const x = linearScale(this.start, this.end, MARGIN.left, width - MARGIN.right);
    const y = linearScale(low, high, chartBottom - MARGIN.bottom, MARGIN.top);
    return { width, narrow, chartBottom, low, high, x, y };
  }

  protected override render(): TemplateResult {
    const { width, narrow, chartBottom, low, high, x, y } = this.#layout();
    const height = chartBottom + 34;
    const plotBottom = chartBottom - MARGIN.bottom;
    const strip = chartBottom + 4;
    const step = high - low > 70 ? 20 : 10;
    const values: number[] = [];
    for (let v = low; v <= high; v += step) {
      values.push(v);
    }
    const ticks = timeTicks(
      this.start,
      this.end,
      this.tz,
      narrow ? this.tickHours * 2 : this.tickHours,
    );
    const [first, second] = ticks;
    const spacing = first && second ? x(second.at) - x(first.at) : Number.POSITIVE_INFINITY;

    return html`<svg
        viewBox="0 0 ${width} ${height}"
        width=${width}
        height=${height}
        role="img"
        aria-label=${this.label}
        @pointermove=${this.#onPointer}
        @pointerdown=${this.#onPointerDown}
        @pointerleave=${this.#onLeave}
      >
        ${this.heating.map(
          ([
            a,
            b,
          ]) => svg`<rect x=${x(a)} y=${MARGIN.top} width=${Math.max(1, x(b) - x(a))} height=${plotBottom - MARGIN.top}
          style="fill:color-mix(in srgb, var(--tp-heat) 13%, transparent)"></rect>`,
        )}
        ${values.map(
          (
            v,
          ) => svg`<line class="grid" x1=${MARGIN.left} x2=${width - MARGIN.right} y1=${y(v)} y2=${y(v)}></line>
          <text class="ax" x=${MARGIN.left - 7} y=${y(v) + 4} text-anchor="end">${v / 10}°</text>`,
        )}
        ${ticks.map((tick) => {
          const tx = x(tick.at);
          const label =
            tx > MARGIN.left + 18 && tx < width - MARGIN.right - 18
              ? svg`<text class="ax ${tick.midnight ? "b" : ""}" x=${tx} y=${chartBottom - 8} text-anchor="middle">${tickLabel(
                  tick,
                  this.strings,
                  this.locale,
                  this.hour12,
                  spacing < 60 && !tick.midnight,
                )}</text>`
              : nothing;
          return svg`<line class="grid" x1=${tx} x2=${tx} y1=${MARGIN.top} y2=${plotBottom}
          style=${tick.midnight ? "stroke:var(--tp-muted);opacity:.5" : ""}></line>${label}`;
        })}
        <path
          d=${planPath(this.plan, x, y)}
          fill="none"
          style="stroke:var(--tp-muted)"
          stroke-width="1.5"
          stroke-dasharray="5 4"
        ></path>
        <path
          d=${stepsPath(this.setpoint, this.start, this.end, x, y)}
          fill="none"
          style="stroke:var(--tp-ink)"
          stroke-width="1.5"
        ></path>
        <path
          d=${measuredPath(this.measured, Math.min(this.end, this.dataEnd), x, y)}
          fill="none"
          style="stroke:${this.color}"
          stroke-width="2.2"
          stroke-linejoin="round"
        ></path>
        ${this.#markers(x, width, plotBottom)}
        <text class="ax" x=${MARGIN.left - 7} y=${strip + 11} text-anchor="end">
          ${this.strings.overview.heating_short}
        </text>
        <rect
          x=${MARGIN.left}
          y=${strip}
          width=${width - MARGIN.left - MARGIN.right}
          height="14"
          rx="3"
          style="fill:var(--tp-surface-2)"
        ></rect>
        ${this.heating.map(
          ([a, b]) =>
            svg`<rect x=${x(a)} y=${strip} width=${Math.max(1, x(b) - x(a))} height="14" style="fill:var(--tp-heat)"></rect>`,
        )}
        ${
          this.pointer === null
            ? nothing
            : svg`<line x1=${x(this.pointer)} x2=${x(this.pointer)} y1=${MARGIN.top} y2=${strip + 14}
              style="stroke:var(--tp-ink);opacity:.35;pointer-events:none"></line>`
        }</svg
      >${this.#tooltip(x, width)}`;
  }

  #markers(x: Scale, width: number, plotBottom: number): SVGTemplateResult[] {
    const positions = this.markers.map((marker) => x(marker.at));
    let lastRight = Number.NEGATIVE_INFINITY;
    return this.markers.map((marker, index) => {
      const mx = positions[index] ?? 0;
      const right = mx > width - 90;
      const textWidth = marker.label.length * 6.5;
      const left = right ? mx - 7 - textWidth : mx + 7;
      // A label is left out (the line stays) where it would cover another label or marker.
      const clear =
        left > lastRight + 4 &&
        positions.every(
          (other, j) => j === index || other < left - 6 || other > left + textWidth + 6,
        );
      if (clear) {
        lastRight = left + textWidth;
      }
      return svg`<line x1=${mx} x2=${mx} y1=${MARGIN.top - 6} y2=${plotBottom} style="stroke:var(--tp-now)" stroke-dasharray="2 3"></line>
        <circle cx=${mx} cy=${MARGIN.top - 8} r="4" style="fill:var(--tp-now)"></circle>
        ${
          clear
            ? svg`<text class="marker" x=${right ? mx - 7 : mx + 7} y=${MARGIN.top - 4.5} text-anchor=${right ? "end" : "start"}>${marker.label}</text>`
            : nothing
        }`;
    });
  }

  #tooltip(x: Scale, width: number): TemplateResult | typeof nothing {
    const at = this.pointer;
    if (at === null) {
      return nothing;
    }
    const date = localDateOf(at, this.tz);
    const minute = Math.floor(
      (this.tz.wallMs(at) - Date.UTC(date.year, date.month - 1, date.day)) / 60_000,
    );
    const value = (tenths: number | null) =>
      tenths === null ? "—" : formatTenths(tenths, this.locale);
    const setpoint = stepAt(this.setpoint, at);
    const planned = planAt(this.plan, at);
    const heating = this.heating.some(([a, b]) => a <= at && at < b);
    const outdoor = this.outdoor === null ? null : stepAt(this.outdoor, at);
    const rect = this.getBoundingClientRect();
    const left = tooltipLeft(x(at) * (rect.width / width || 1), 190, rect.width);
    const o = this.strings.overview;
    return html`<div class="tip" style="left:${left}px" role="status">
      <div class="t">
        ${dateLabel(date, this.strings)}, ${formatMinute(minute, this.locale, this.hour12)}
      </div>
      <div class="r">
        <span class="n">${o.tip_measured}</span
        ><span class="v">${value(stepAt(this.measured, at))}</span>
      </div>
      <div class="r">
        <span class="n"
          >${o.tip_setpoint}${
            setpoint !== null && planned !== null && setpoint !== planned
              ? ` (${o.tip_manual})`
              : ""
          }</span
        ><span class="v">${value(setpoint)}</span>
      </div>
      <div class="r">
        <span class="n">${o.legend_plan}</span><span class="v">${value(planned)}</span>
      </div>
      <div class="r">
        <span class="n">${o.tip_heating}</span><span class="v">${heating ? o.yes : o.no}</span>
      </div>
      ${
        this.outdoor === null
          ? nothing
          : html`<div class="r">
              <span class="n">${o.tip_outdoor}</span><span class="v">${value(outdoor)}</span>
            </div>`
      }
    </div>`;
  }

  #instantAt(event: PointerEvent): number | null {
    const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
    const { width, x } = this.#layout();
    const px = ((event.clientX - rect.left) * width) / rect.width;
    if (px < MARGIN.left || px > width - MARGIN.right) {
      return null;
    }
    return Math.min(this.end, Math.max(this.start, x.invert(px)));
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
}

function r(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function planPath(plan: readonly PlanPiece[], x: Scale, y: Scale): string {
  return plan
    .filter(([, , v]) => v !== null)
    .map(([a, b, v]) => `M${r(x(a))},${r(y(v ?? 0))}H${r(x(b))}`)
    .join("");
}

function stepsPath(steps: readonly Step[], start: number, end: number, x: Scale, y: Scale): string {
  let path = "";
  steps.forEach(([at, value], i) => {
    const until = steps[i + 1]?.[0] ?? end;
    if (value !== null && until > start) {
      path += `M${r(x(Math.max(at, start)))},${r(y(value))}H${r(x(Math.min(until, end)))}`;
    }
  });
  return path;
}

/**
 * Measurements joined by lines; Home Assistant records a value only when it changes, so the last
 * one holds until `until`. A gap (`null`) breaks the line.
 */
function measuredPath(readings: readonly Reading[], until: number, x: Scale, y: Scale): string {
  let path = "";
  let last: number | null = null;
  for (const [at, value] of readings) {
    if (value === null) {
      if (last !== null) {
        path += `H${r(x(at))}`;
      }
      last = null;
      continue;
    }
    path += `${last === null ? "M" : "L"}${r(x(at))},${r(y(value))}`;
    last = at;
  }
  if (last !== null && until > last) {
    path += `H${r(x(until))}`;
  }
  return path;
}

if (!customElements.get("termoplan-room-chart")) {
  customElements.define("termoplan-room-chart", RoomChart);
}

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-room-chart": RoomChart;
  }
}
