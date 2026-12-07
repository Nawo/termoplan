/**
 * The day chart of the schedule editor: the plan as steps, draggable points, value labels and the
 * "now" marker. It only reports intentions (select, move, add, remove); the card applies them, so
 * every rule about valid points lives in `core/editing`.
 */

import {
  css,
  html,
  LitElement,
  svg,
  type TemplateResult,
  type PropertyValues,
  type SVGTemplateResult,
} from "lit";
import { property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";

import { formatMinute, formatTenths } from "../core/format";
import {
  type Box,
  hourTicks,
  linearScale,
  placeLabels,
  stepPath,
  type ValueRange,
  valueTicks,
} from "../core/geometry";
import { type Day, MINUTES_PER_DAY } from "../core/schedule";
import { fill, type Strings } from "../i18n";
import { tokens } from "./styles";

export interface MoveDetail {
  readonly index: number;
  readonly minute: number;
  readonly tenths: number;
}

export interface NudgeDetail {
  readonly index: number;
  readonly minutes: number;
  readonly steps: number;
}

declare global {
  interface HTMLElementEventMap {
    "tp-select": CustomEvent<{ index: number | null }>;
    "tp-move": CustomEvent<MoveDetail>;
    "tp-commit": CustomEvent<undefined>;
    "tp-add": CustomEvent<{ minute: number; tenths: number }>;
    "tp-nudge": CustomEvent<NudgeDetail>;
    "tp-remove": CustomEvent<{ index: number }>;
  }
}

const MARGIN = { left: 38, right: 14, top: 26, bottom: 28 };
const NARROW = 520;
const LABEL_WIDTH = 40;

export class DayChart extends LitElement {
  @property({ attribute: false }) day!: Day;
  @property({ attribute: false }) range!: ValueRange;
  @property({ attribute: false }) strings!: Strings;
  @property() color = "var(--blue-color)";
  @property() locale = "en";
  @property({ type: Boolean }) hour12 = false;
  @property({ type: Boolean, reflect: true }) readonly = false;
  /** Minutes an arrow key moves a point (Shift moves an hour). */
  @property({ type: Number }) snapMinutes = 5;
  @property({ attribute: false }) selected: number | null = null;
  /** Minute of the day to mark as "now", or null when the day shown is not today. */
  @property({ attribute: false }) nowMinute: number | null = null;
  @property() dayName = "";

  @state() private width = 600;
  #observer: ResizeObserver | undefined;
  #drag: { pointer: number; index: number } | null = null;
  /** Move keyboard focus to the selected point after the next render. */
  #focusSelected = false;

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
      .pt {
        cursor: grab;
        touch-action: none;
        outline: none;
      }
      :host([readonly]) .pt {
        cursor: default;
      }
      .pt:focus-visible .dot {
        stroke-width: 4;
      }
      .pl {
        fill: var(--tp-ink);
        font-size: 12px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        pointer-events: none;
      }
      .pill-t {
        fill: var(--tp-accent-ink);
        font-size: 11px;
        font-weight: 600;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    // Applying the width in the next frame keeps the resize from re-triggering the observer
    // within the same frame ("ResizeObserver loop" errors, which Home Assistant logs).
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

  /** Focus the selected point after the next update (keyboard editing). */
  focusSelected(): void {
    this.#focusSelected = true;
    this.requestUpdate();
  }

  protected override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    if (this.#focusSelected && this.selected !== null) {
      this.#focusSelected = false;
      this.renderRoot
        .querySelector<SVGGElement>(`.pt[data-index="${String(this.selected)}"]`)
        ?.focus();
    }
  }

  private get geometry() {
    const width = Math.max(280, this.width);
    const height = width < NARROW ? 240 : 290;
    const x = linearScale(0, MINUTES_PER_DAY, MARGIN.left, width - MARGIN.right);
    const y = linearScale(this.range.low, this.range.high, height - MARGIN.bottom, MARGIN.top);
    return { width, height, x, y, narrow: width < NARROW };
  }

  protected override render(): TemplateResult {
    const { width, height, x, y, narrow } = this.geometry;
    const day = this.day;
    const path = stepPath(day, x, y);
    const nowCaption = this.#nowCaption(width, x);
    const labels = placeLabels(
      day.map((p) => ({ x: x(p.minute), y: y(p.tenths) })),
      {
        selected: this.selected,
        obstacles: nowCaption === null ? [] : [nowCaption.box],
        bounds: { x0: MARGIN.left, x1: width, y0: 0, y1: height - MARGIN.bottom },
        labelWidth: LABEL_WIDTH,
      },
    );
    const hourStep = narrow ? 360 : 180;
    const hourPixels = x(hourStep) - x(0);
    const selectedPoint = this.selected === null ? undefined : day[this.selected];

    return html`<svg
      viewBox="0 0 ${width} ${height}"
      width=${width}
      height=${height}
      role="group"
      aria-label=${fill(this.strings.editor.chart_label, { day: this.dayName })}
      @pointerdown=${this.#onPointerDown}
      @pointermove=${this.#onPointerMove}
      @pointerup=${this.#onPointerUp}
      @pointercancel=${this.#onPointerUp}
      @dblclick=${this.#onDoubleClick}
      @keydown=${this.#onKeyDown}
      @focusin=${this.#onFocusIn}
    >
      ${valueTicks(this.range).map(
        (
          v,
        ) => svg`<line class="grid" x1=${MARGIN.left} x2=${width - MARGIN.right} y1=${y(v)} y2=${y(v)}></line>
          <text class="ax" x=${MARGIN.left - 7} y=${y(v) + 4} text-anchor="end">${v / 10}°</text>`,
      )}
      ${hourTicks(narrow).map(
        (
          m,
        ) => svg`<line class="grid" x1=${x(m)} x2=${x(m)} y1=${MARGIN.top} y2=${height - MARGIN.bottom}></line>
          <text class="ax" x=${x(m)} y=${height - 8} text-anchor=${anchorFor(m)}>${
            hourPixels < 72 ? String(m / 60) : formatMinute(m, this.locale, this.hour12)
          }</text>`,
      )}
      <path d="${path}V${y(this.range.low)}H${x(0)}Z" style="fill:${this.color};opacity:.12"></path>
      <path
        d=${path}
        fill="none"
        style="stroke:${this.color}"
        stroke-width="2.5"
        stroke-linejoin="round"
      ></path>
      ${nowCaption?.template}
      ${repeat(
        day,
        (_, i) => i,
        (point, i) => {
          const selected = i === this.selected;
          const cx = x(point.minute);
          const cy = y(point.tenths);
          const label = labels[i];
          return svg`<g class="pt" data-index=${i} tabindex=${this.readonly ? -1 : 0} role="slider"
              aria-label=${fill(this.strings.editor.point_label, { n: i + 1 })}
              aria-valuenow=${point.tenths / 10}
              aria-valuemin=${this.range.low / 10}
              aria-valuemax=${this.range.high / 10}
              aria-valuetext="${formatMinute(point.minute, this.locale, this.hour12)}, ${formatTenths(point.tenths, this.locale)}"
              aria-readonly=${this.readonly ? "true" : "false"}>
            <circle cx=${cx} cy=${cy} r="18" fill="transparent"></circle>
            <circle class="dot" cx=${cx} cy=${cy} r=${selected ? 7.5 : 6} stroke-width="2.5"
              style="stroke:${this.color};fill:${selected ? this.color : "var(--tp-surface)"}"></circle>
            ${
              label
                ? svg`<text class="pl" x=${label.textX} y=${label.textY} text-anchor=${label.anchor}>${formatTenths(point.tenths, this.locale)}</text>`
                : null
            }
          </g>`;
        },
      )}
      ${selectedPoint === undefined ? null : this.#timePill(selectedPoint.minute, x, width, height)}
    </svg>`;
  }

  #nowCaption(
    width: number,
    x: (minute: number) => number,
  ): { box: Box; template: SVGTemplateResult } | null {
    if (this.nowMinute === null) {
      return null;
    }
    const nx = x(this.nowMinute);
    const right = nx > width - 90;
    const text = fill(this.strings.editor.now, {
      time: formatMinute(this.nowMinute, this.locale, this.hour12),
    });
    return {
      box: { x0: right ? nx - 80 : nx, x1: right ? nx : nx + 80, y0: 0, y1: MARGIN.top - 4 },
      template: svg`<line class="now" x1=${nx} x2=${nx} y1=${MARGIN.top - 6} y2=${this.geometry.height - MARGIN.bottom}></line>
        <text class="now-t" x=${nx + (right ? -5 : 5)} y=${MARGIN.top - 10} text-anchor=${right ? "end" : "start"}>${text}</text>`,
    };
  }

  #timePill(
    minute: number,
    x: (minute: number) => number,
    width: number,
    height: number,
  ): SVGTemplateResult {
    const px = Math.min(width - MARGIN.right - 26, Math.max(MARGIN.left + 26, x(minute)));
    return svg`<rect x=${px - 26} y=${height - MARGIN.bottom + 3} width="52" height="19" rx="5" style="fill:var(--tp-accent)"></rect>
      <text class="pill-t" x=${px} y=${height - MARGIN.bottom + 16.5} text-anchor="middle">${formatMinute(minute, this.locale, this.hour12)}</text>`;
  }

  #pointIndex(event: Event): number | null {
    const target = event.target;
    const group = target instanceof Element ? target.closest<SVGGElement>(".pt") : null;
    return group === null ? null : Number(group.dataset["index"]);
  }

  /** Chart coordinates (minute, tenths) of a pointer event. */
  #valueAt(event: MouseEvent): { minute: number; tenths: number } {
    const svgElement = event.currentTarget as SVGSVGElement;
    const rect = svgElement.getBoundingClientRect();
    const { width, x, y } = this.geometry;
    const scale = width / rect.width;
    return {
      minute: x.invert((event.clientX - rect.left) * scale),
      tenths: y.invert((event.clientY - rect.top) * scale),
    };
  }

  #onPointerDown = (event: PointerEvent): void => {
    const index = this.#pointIndex(event);
    this.#emit("tp-select", { index });
    if (index === null || this.readonly || event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.#drag = { pointer: event.pointerId, index };
    (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
  };

  #onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.#drag?.pointer) {
      return;
    }
    this.#emit("tp-move", { index: this.#drag.index, ...this.#valueAt(event) });
  };

  #onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.#drag?.pointer) {
      return;
    }
    this.#drag = null;
    this.#emit("tp-commit", undefined);
  };

  #onDoubleClick = (event: MouseEvent): void => {
    if (this.readonly || this.#pointIndex(event) !== null) {
      return;
    }
    this.#emit("tp-add", this.#valueAt(event));
  };

  #onFocusIn = (event: FocusEvent): void => {
    const index = this.#pointIndex(event);
    if (index !== null && index !== this.selected) {
      this.#emit("tp-select", { index });
    }
  };

  #onKeyDown = (event: KeyboardEvent): void => {
    const index = this.#pointIndex(event);
    if (index === null || this.readonly) {
      return;
    }
    const minutes = event.shiftKey ? 60 : this.snapMinutes;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-minutes, 0],
      ArrowRight: [minutes, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    };
    const move = moves[event.key];
    if (move !== undefined) {
      event.preventDefault();
      this.#focusSelected = true;
      this.#emit("tp-nudge", { index, minutes: move[0], steps: move[1] });
    } else if ((event.key === "Delete" || event.key === "Backspace") && index > 0) {
      event.preventDefault();
      this.#focusSelected = true;
      this.#emit("tp-remove", { index });
    }
  };

  #emit<K extends keyof HTMLElementEventMap>(
    type: K,
    detail: HTMLElementEventMap[K] extends CustomEvent<infer D> ? D : never,
  ): void {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}

function anchorFor(minute: number): "start" | "middle" | "end" {
  if (minute <= 0) {
    return "start";
  }
  return minute >= MINUTES_PER_DAY ? "end" : "middle";
}

if (!customElements.get("termoplan-day-chart")) {
  customElements.define("termoplan-day-chart", DayChart);
}

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-day-chart": DayChart;
  }
}
