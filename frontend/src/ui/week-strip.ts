/** The week overview of the editor: one coloured strip per day; choosing a day edits it. */

import { css, html, LitElement, svg, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";

import { temperatureColor } from "../core/colors";
import { linearScale } from "../core/geometry";
import { MINUTES_PER_DAY, type Week, type Weekday } from "../core/schedule";
import { fill, type Strings } from "../i18n";
import { tokens } from "./styles";

declare global {
  interface HTMLElementEventMap {
    "tp-day": CustomEvent<{ day: Weekday }>;
  }
}

const LABEL = 28;
const ROW = 17;
const GAP = 4;
const TOP = 2;
const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

export class WeekStrip extends LitElement {
  @property({ attribute: false }) week!: Week;
  @property({ attribute: false }) strings!: Strings;
  @property({ attribute: false }) selected: Weekday = 0;
  /** Today's weekday and minute in the server's time zone, for the "now" tick. */
  @property({ attribute: false }) now: { day: Weekday; minute: number } | null = null;

  @state() private width = 320;
  #observer: ResizeObserver | undefined;

  static override styles = [
    tokens,
    css`
      :host {
        display: block;
        min-width: 0;
      }
      svg {
        display: block;
        width: 100%;
        height: auto;
      }
      .ax {
        fill: var(--tp-muted);
        font-size: 11px;
      }
      .ax.sel {
        fill: var(--tp-ink);
        font-weight: 600;
      }
      .row {
        cursor: pointer;
        outline: none;
      }
      .row:focus-visible .frame {
        stroke: var(--tp-accent);
        stroke-width: 2.5;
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

  protected override render(): TemplateResult {
    const width = Math.max(240, this.width);
    const height = TOP + 7 * (ROW + GAP) + 18;
    const x = linearScale(0, MINUTES_PER_DAY, LABEL, width - 4);
    const now = this.now;
    return html`<svg
      viewBox="0 0 ${width} ${height}"
      width=${width}
      height=${height}
      role="group"
      aria-label=${this.strings.editor.week_label}
      @click=${this.#onActivate}
      @keydown=${this.#onKey}
    >
      ${WEEKDAYS.map((weekday) => {
        const day = this.week[weekday];
        const y0 = TOP + weekday * (ROW + GAP);
        const selected = weekday === this.selected;
        return svg`<g class="row" data-day=${weekday} role="button" tabindex="0"
            aria-pressed=${selected ? "true" : "false"}
            aria-label=${fill(this.strings.editor.edit_day, { day: this.strings.days.long[weekday] ?? "" })}>
          <text class="ax ${selected ? "sel" : ""}" x="0" y=${y0 + 12.5}>${this.strings.days.short[weekday]}</text>
          ${day.map((point, i) => {
            const end = day[i + 1]?.minute ?? MINUTES_PER_DAY;
            return svg`<rect x=${x(point.minute)} y=${y0} height=${ROW}
              width=${Math.max(0.5, x(end) - x(point.minute))} style="fill:${temperatureColor(point.tenths)}"></rect>`;
          })}
          <rect class="frame" x=${x(0) - 1.5} y=${y0 - 1.5} width=${x(MINUTES_PER_DAY) - x(0) + 3} height=${ROW + 3}
            rx="3" fill="none" style="stroke:${selected ? "var(--tp-ink)" : "transparent"}" stroke-width="1.5"></rect>
        </g>`;
      })}
      ${[0, 360, 720, 1080, 1440].map(
        (m) => svg`<text class="ax" x=${x(m)} y=${height - 3}
          text-anchor=${m === 0 ? "start" : m === MINUTES_PER_DAY ? "end" : "middle"}>${m / 60}</text>`,
      )}
      ${
        now === null
          ? null
          : svg`<line x1=${x(now.minute)} x2=${x(now.minute)} y1=${TOP + now.day * (ROW + GAP) - 2}
              y2=${TOP + now.day * (ROW + GAP) + ROW + 2} style="stroke:var(--tp-ink)" stroke-width="2"></line>`
      }
    </svg>`;
  }

  #dayOf(event: Event): Weekday | null {
    const target = event.target;
    const row = target instanceof Element ? target.closest<SVGGElement>(".row") : null;
    return row === null ? null : (Number(row.dataset["day"]) as Weekday);
  }

  #onActivate = (event: Event): void => {
    const day = this.#dayOf(event);
    if (day !== null) {
      this.dispatchEvent(new CustomEvent("tp-day", { detail: { day } }));
    }
  };

  #onKey = (event: KeyboardEvent): void => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.#onActivate(event);
    }
  };
}

if (!customElements.get("termoplan-week-strip")) {
  customElements.define("termoplan-week-strip", WeekStrip);
}

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-week-strip": WeekStrip;
  }
}
