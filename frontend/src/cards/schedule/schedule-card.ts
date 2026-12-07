/**
 * Card 1: the schedule editor (`custom:termoplan-schedule-card`).
 *
 * The card owns no schedule data: it shows what the integration announces and sends edits back.
 * Each room has an edit session that saves automatically and reconciles concurrent changes.
 */

import { css, html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";
import { state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { styleMap } from "lit/directives/style-map.js";

import { roomColor, temperatureColor } from "../../core/colors";
import {
  addPoint,
  addPointInLargestGap,
  copyDay,
  type EditResult,
  type Limits,
  movePoint,
  nudgeTenths,
  removePoint,
  setMinute,
  setTenths,
  withDay,
} from "../../core/editing";
import {
  formatMinute,
  formatNumber,
  formatStep,
  formatTenths,
  parseDecimal,
  parseTimeInput,
  timeInputValue,
} from "../../core/format";
import { displayRange, type ValueRange } from "../../core/geometry";
import { type Day, MAX_TENTHS, MIN_TENTHS, type Week, type Weekday } from "../../core/schedule";
import { toTenths } from "../../core/temps";
import { addDays, localDateOf, weekdayOf, zone, type Zone } from "../../core/zoned";
import type { Info, RoomData, RoomInfo } from "../../data/api";
import { type HomeAssistant, uses12HourClock } from "../../data/hass";
import { EditSession } from "../../data/session";
import { storeFor, type TermoplanStore } from "../../data/store";
import { fill, fillParts, type Strings, stringsFor } from "../../i18n";
import "../../ui/day-chart";
import type { DayChart, MoveDetail, NudgeDetail } from "../../ui/day-chart";
import { controls, tokens } from "../../ui/styles";
import "../../ui/week-strip";
import { API_VERSION } from "../../version";
import { CARD_TYPE, parseConfig, type ScheduleCardConfig } from "./config";

const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const CLOCK_MS = 30_000;
const DEFAULT_LIMITS = { low: 50, high: 300 };

interface Now {
  readonly day: Weekday;
  readonly minute: number;
}

export class ScheduleCard extends LitElement {
  @state() private config: ScheduleCardConfig | undefined;
  @state() private room: string | null = null;
  @state() private day: Weekday | null = null;
  @state() private selected: number | null = null;
  @state() private copyTargets: ReadonlySet<Weekday> = new Set();
  /** The day being dragged and the value range frozen at drag start. */
  @state() private drag: { day: Day; range: ValueRange } | null = null;
  @state() private now = Date.now();

  #hass: HomeAssistant | undefined;
  #store: TermoplanStore | undefined;
  #unsubscribe: (() => void) | undefined;
  #clock: ReturnType<typeof setInterval> | undefined;
  readonly #sessions = new Map<string, EditSession>();

  static getStubConfig(): Record<string, unknown> {
    return { type: `custom:${CARD_TYPE}` };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(`${CARD_TYPE}-editor`);
  }

  setConfig(config: unknown): void {
    this.config = parseConfig(config);
  }

  set hass(hass: HomeAssistant) {
    this.#hass = hass;
    this.#connect();
    this.requestUpdate();
  }

  getCardSize(): number {
    return 12;
  }

  getGridOptions(): Record<string, number> {
    return { columns: 12, min_columns: 6 };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#connect();
    this.#clock = setInterval(() => {
      this.now = Date.now();
    }, CLOCK_MS);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearInterval(this.#clock);
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    for (const session of this.#sessions.values()) {
      session.flush();
    }
  }

  #connect(): void {
    if (this.#hass === undefined || !this.isConnected || this.#unsubscribe !== undefined) {
      return;
    }
    this.#store = storeFor(this.#hass.connection);
    this.#unsubscribe = this.#store.subscribe(() => {
      this.#onStore();
    });
    this.#onStore();
  }

  #onStore(): void {
    const state = this.#store?.state;
    if (state?.status === "ready") {
      for (const [key, session] of this.#sessions) {
        session.serverUpdate(state.rooms.get(key)?.schedule ?? null);
      }
    }
    this.requestUpdate();
  }

  #session(room: RoomData, store: TermoplanStore): EditSession {
    let session = this.#sessions.get(room.key);
    if (session === undefined) {
      session = new EditSession(
        room.schedule,
        (week, baseRev) => store.setSchedule(room.key, week, baseRev),
        () => {
          this.requestUpdate();
        },
      );
      this.#sessions.set(room.key, session);
    }
    return session;
  }

  protected override willUpdate(changed: PropertyValues): void {
    if (changed.has("config")) {
      this.room = null;
      this.selected = null;
    }
  }

  protected override render(): TemplateResult | typeof nothing {
    const hass = this.#hass;
    const config = this.config;
    if (hass === undefined || config === undefined) {
      return nothing;
    }
    const strings = stringsFor(hass.locale.language);
    const store = this.#store;
    const state = store?.state ?? { status: "loading" as const };
    if (store === undefined || state.status === "loading") {
      return this.#frame(config, html`<div class="loading" aria-busy="true"></div>`);
    }
    if (state.status === "error") {
      return this.#frame(
        config,
        html`<div class="notice error">${strings.errors[state.error]}</div>`,
      );
    }
    const rooms = visibleRooms(state.info, config);
    if (rooms.length === 0) {
      return this.#frame(config, html`<div class="notice warn">${strings.errors.no_rooms}</div>`);
    }
    const roomKey =
      this.room ??
      (rooms.some((r) => r.key === config.default_room) ? config.default_room : undefined) ??
      rooms[0]?.key;
    const room = rooms.find((r) => r.key === roomKey) ?? rooms[0];
    const data = room === undefined ? undefined : state.rooms.get(room.key);
    if (room === undefined || data === undefined) {
      return this.#frame(
        config,
        html`<div class="notice warn">
          ${fill(strings.errors.unknown_room, { room: roomKey ?? "" })}
        </div>`,
      );
    }
    return this.#frame(
      config,
      this.#renderEditor(
        hass,
        config,
        strings,
        state.info,
        rooms,
        room,
        this.#session(data, store),
        data,
      ),
    );
  }

  #frame(config: ScheduleCardConfig, content: unknown) {
    return html`<ha-card .header=${config.title}
      ><div class="wrap"><div class="card-in">${content}</div></div></ha-card
    >`;
  }

  #renderEditor(
    hass: HomeAssistant,
    config: ScheduleCardConfig,
    strings: Strings,
    info: Info,
    rooms: readonly RoomInfo[],
    room: RoomInfo,
    session: EditSession,
    data: RoomData,
  ) {
    const locale = hass.locale.language;
    const hour12 = uses12HourClock(hass.locale);
    const tz = zone(info.time_zone);
    const now = nowIn(tz, this.now);
    const day = this.day ?? now.day;
    const week = session.week;
    const color = roomColor(room.color, info.rooms.indexOf(room));
    const apiMismatch = info.api_version !== API_VERSION;
    const readonly = !info.can_edit || apiMismatch;
    const limits = this.#limits(hass, room, config);
    const dayName = strings.days.long[day] ?? "";

    return html`
      ${apiMismatch ? html`<div class="notice error" role="alert">${strings.errors.api_mismatch}</div>` : nothing}
      ${rooms.length > 1 ? this.#roomList(hass, info, rooms, room, strings, locale) : nothing}
      ${this.#status(hass, strings, room, data, tz, locale, hour12)}
      ${info.observation_only ? html`<div class="sub obs">${strings.editor.observation}</div>` : nothing}
      ${!info.can_edit ? html`<div class="notice">${strings.editor.read_only}</div>` : nothing}
      ${this.#conflictNotice(session, strings)}
      <div class="dayline">
        <h3>${day === now.day ? fill(strings.editor.today, { day: dayName }) : dayName}</h3>
        <span class="sub">${strings.editor.day_hint}</span>
        <span class="save" role="status">${this.#saveStatus(session, strings)}</span>
      </div>
      ${
        week === null
          ? this.#noPlan(hass, strings, room, session, limits, readonly)
          : this.#planEditor(
              strings,
              week,
              day,
              now,
              color,
              limits,
              readonly,
              dayName,
              locale,
              hour12,
              session,
            )
      }
    `;
  }

  #planEditor(
    strings: Strings,
    week: Week,
    day: Weekday,
    now: Now,
    color: string,
    limits: Limits,
    readonly: boolean,
    dayName: string,
    locale: string,
    hour12: boolean,
    session: EditSession,
  ) {
    const shown = this.drag?.day ?? week[day];
    const range =
      this.drag?.range ??
      displayRange(
        week.flatMap((d) => d.map((p) => p.tenths)),
        { low: limits.minTenths, high: limits.maxTenths },
      );
    const apply = (result: EditResult, message?: string) => {
      if (result.ok) {
        session.edit(withDay(week, day, result.edit.day));
        this.selected = result.edit.index;
        if (message !== undefined) {
          this.#toast(message);
        }
      } else {
        this.#toast(strings.editor.refused[result.reason]);
        this.requestUpdate();
      }
    };
    const chart = () => this.renderRoot.querySelector<DayChart>("termoplan-day-chart");

    return html`
      <termoplan-day-chart
        .day=${shown}
        .range=${range}
        .strings=${strings}
        .color=${color}
        .locale=${locale}
        .hour12=${hour12}
        .readonly=${readonly}
        .snapMinutes=${limits.snapMinutes}
        .selected=${this.selected}
        .nowMinute=${day === now.day ? now.minute : null}
        .dayName=${dayName}
        @tp-select=${(e: CustomEvent<{ index: number | null }>) => {
          this.selected = e.detail.index;
        }}
        @tp-move=${(e: CustomEvent<MoveDetail>) => {
          const edit = movePoint(shown, e.detail.index, e.detail.minute, e.detail.tenths, limits);
          this.drag = { day: edit.day, range };
        }}
        @tp-commit=${() => {
          if (this.drag !== null) {
            session.edit(withDay(week, day, this.drag.day));
            this.drag = null;
          }
        }}
        @tp-add=${(e: CustomEvent<{ minute: number; tenths: number }>) => {
          apply(addPoint(shown, e.detail.minute, e.detail.tenths, limits));
        }}
        @tp-nudge=${(e: CustomEvent<NudgeDetail>) => {
          const point = shown[e.detail.index];
          if (point !== undefined) {
            const edit = movePoint(
              shown,
              e.detail.index,
              point.minute + e.detail.minutes,
              point.tenths + e.detail.steps * limits.stepTenths,
              limits,
            );
            apply({ ok: true, edit });
            chart()?.focusSelected();
          }
        }}
        @tp-remove=${(e: CustomEvent<{ index: number }>) => {
          apply(removePoint(shown, e.detail.index), strings.editor.removed);
          chart()?.focusSelected();
        }}
      ></termoplan-day-chart>
      ${readonly ? nothing : html`<p class="hint"><span class="fine">${strings.editor.hint_fine}</span><span class="touch">${strings.editor.hint_touch}</span></p>`}
      <div class="bottom">
        ${this.#pointList(strings, shown, limits, readonly, locale, apply)}
        <div class="box b-week">
          <div class="box-head">
            <h3>${strings.editor.week_title}</h3>
            <span class="sub">${strings.editor.week_hint}</span>
          </div>
          <termoplan-week-strip
            .week=${withDay(week, day, shown)}
            .strings=${strings}
            .selected=${day}
            .now=${now}
            @tp-day=${(e: CustomEvent<{ day: Weekday }>) => {
              this.day = e.detail.day;
              this.selected = null;
              this.copyTargets = new Set();
            }}
          ></termoplan-week-strip>
        </div>
        ${readonly ? nothing : this.#copyBox(strings, week, day, session)}
      </div>
    `;
  }

  #pointList(
    strings: Strings,
    day: Day,
    limits: Limits,
    readonly: boolean,
    locale: string,
    apply: (r: EditResult, m?: string) => void,
  ) {
    const step = formatStep(limits.stepTenths, locale);
    return html`<div class="box b-points">
      <div class="box-head">
        <h3>${fill(strings.editor.points_title, { count: day.length })}</h3>
        ${
          readonly
            ? nothing
            : html`<button
                class="btn"
                @click=${() => {
                  apply(addPointInLargestGap(day, limits));
                }}
              >
                ${strings.editor.add_point}
              </button>`
        }
      </div>
      <div class="plist">
        ${day.map(
          (point, i) =>
            html`<div
              class="prow ${i === this.selected ? "sel" : ""}"
              @click=${() => {
                this.selected = i;
              }}
            >
              <span
                class="sw"
                style=${styleMap({ background: temperatureColor(point.tenths) })}
              ></span>
              <input
                class="t"
                type="time"
                step="60"
                .value=${live(timeInputValue(point.minute))}
                ?disabled=${readonly || i === 0}
                title=${i === 0 ? strings.editor.first_point_fixed : ""}
                aria-label=${fill(strings.editor.time_of_point, { n: i + 1 })}
                @change=${(e: Event) => {
                  const minute = parseTimeInput((e.target as HTMLInputElement).value);
                  if (minute === null) {
                    this.requestUpdate();
                    return;
                  }
                  const result = setMinute(day, i, minute);
                  if (!result.ok && result.reason === "duplicate") {
                    this.#toast(
                      fill(strings.editor.refused.duplicate, { time: timeInputValue(minute) }),
                    );
                    this.requestUpdate();
                  } else {
                    apply(result);
                  }
                }}
              />
              <span class="num">
                <button
                  class="ib"
                  ?disabled=${readonly}
                  aria-label=${fill(strings.editor.lower, { step })}
                  @click=${(e: Event) => {
                    e.stopPropagation();
                    apply({ ok: true, edit: nudgeTenths(day, i, -1, limits) });
                  }}
                >
                  −
                </button>
                <input
                  type="text"
                  inputmode="decimal"
                  autocomplete="off"
                  .value=${live(formatNumber(point.tenths, locale))}
                  ?disabled=${readonly}
                  aria-label=${fill(strings.editor.value_of_point, { n: i + 1 })}
                  @change=${(e: Event) => {
                    const value = parseDecimal((e.target as HTMLInputElement).value);
                    if (value === null) {
                      this.requestUpdate();
                      return;
                    }
                    apply({ ok: true, edit: setTenths(day, i, toTenths(value), limits) });
                  }}
                />
                <button
                  class="ib"
                  ?disabled=${readonly}
                  aria-label=${fill(strings.editor.raise, { step })}
                  @click=${(e: Event) => {
                    e.stopPropagation();
                    apply({ ok: true, edit: nudgeTenths(day, i, 1, limits) });
                  }}
                >
                  +
                </button>
              </span>
              <button
                class="ib del"
                ?disabled=${readonly || i === 0}
                aria-label=${strings.editor.remove}
                @click=${(e: Event) => {
                  e.stopPropagation();
                  apply(removePoint(day, i), strings.editor.removed);
                }}
              >
                ×
              </button>
            </div>`,
        )}
      </div>
    </div>`;
  }

  #copyBox(strings: Strings, week: Week, day: Weekday, session: EditSession) {
    const pick = (days: readonly Weekday[]) => {
      this.copyTargets = new Set(days.filter((d) => d !== day));
    };
    return html`<div class="box b-copy">
      <h3>${strings.days.copy_from[day]}</h3>
      <div class="chips">
        ${WEEKDAYS.filter((d) => d !== day).map(
          (d) =>
            html`<label class="chip"
              ><input
                type="checkbox"
                .checked=${live(this.copyTargets.has(d))}
                @change=${(e: Event) => {
                  const targets = new Set(this.copyTargets);
                  if ((e.target as HTMLInputElement).checked) {
                    targets.add(d);
                  } else {
                    targets.delete(d);
                  }
                  this.copyTargets = targets;
                }}
              />${strings.days.long[d]}</label
            >`,
        )}
      </div>
      <div class="chips">
        <button
          class="btn link"
          @click=${() => {
            pick([0, 1, 2, 3, 4]);
          }}
        >
          ${strings.editor.workdays}
        </button>
        <button
          class="btn link"
          @click=${() => {
            pick([5, 6]);
          }}
        >
          ${strings.editor.weekend}
        </button>
        <button
          class="btn link"
          @click=${() => {
            pick(WEEKDAYS);
          }}
        >
          ${strings.editor.whole_week}
        </button>
      </div>
      <div>
        <button
          class="btn primary"
          @click=${() => {
            const targets = WEEKDAYS.filter((d) => this.copyTargets.has(d));
            if (targets.length === 0) {
              this.#toast(strings.editor.select_days);
              return;
            }
            session.edit(copyDay(week, day, targets));
            this.copyTargets = new Set();
            this.#toast(
              fill(strings.editor.copied, {
                days: targets.map((d) => strings.days.short[d]).join(", "),
              }),
            );
          }}
        >
          ${strings.editor.copy}
        </button>
      </div>
    </div>`;
  }

  #roomList(
    hass: HomeAssistant,
    info: Info,
    rooms: readonly RoomInfo[],
    current: RoomInfo,
    strings: Strings,
    locale: string,
  ) {
    return html`<div class="roomlist" role="radiogroup" aria-label=${strings.editor.rooms_label}>
      ${rooms.map((room) => {
        const measured = measuredTenths(hass, room);
        return html`<button
          class="rbtn"
          role="radio"
          aria-checked=${room.key === current.key ? "true" : "false"}
          style=${styleMap({ "--rc": roomColor(room.color, info.rooms.indexOf(room)) })}
          @click=${() => {
            this.#sessions.get(current.key)?.flush();
            this.room = room.key;
            this.selected = null;
            this.copyTargets = new Set();
          }}
        >
          <i class="dot"></i
          >${room.name}${measured === null ? nothing : html`<span class="tv">${formatTenths(measured, locale)}</span>`}
        </button>`;
      })}
    </div>`;
  }

  #status(
    hass: HomeAssistant,
    strings: Strings,
    room: RoomInfo,
    data: RoomData,
    tz: Zone,
    locale: string,
    hour12: boolean,
  ) {
    const measured = measuredTenths(hass, room);
    const heating = isHeating(hass, room);
    return html`<div class="status">
      <span class="big">${measured === null ? "—" : formatTenths(measured, locale)}</span>
      ${heating === null ? nothing : html`<span class="pill ${heating ? "on" : ""}">${heating ? strings.status.heating : strings.status.idle}</span>`}
      ${data.planned === null ? nothing : html`<span class="it">${strings.status.target_now} <b>${formatTenths(data.planned, locale)}</b></span>`}
      ${
        data.next === null
          ? nothing
          : html`<span class="it"
              >${fillParts(strings.status.then, {
                value: html`<b>${formatTenths(data.next.tenths, locale)}</b>`,
                when: whenLabel(data.next.at, tz, this.now, strings, locale, hour12),
              })}</span
            >`
      }
      <span class="it ents">${room.climate.join(" · ")}</span>
    </div>`;
  }

  #conflictNotice(session: EditSession, strings: Strings) {
    if (session.status !== "conflict") {
      return nothing;
    }
    const days = session.conflicts.map((d) => strings.days.long[d]).join(", ");
    return html`<div class="notice warn" role="alert">
      <span>${fill(strings.editor.conflict, { days })}</span>
      <button
        class="btn"
        @click=${() => {
          session.resolve("theirs");
        }}
      >
        ${strings.editor.keep_theirs}
      </button>
      <button
        class="btn primary"
        @click=${() => {
          session.resolve("mine");
        }}
      >
        ${strings.editor.keep_mine}
      </button>
    </div>`;
  }

  #saveStatus(session: EditSession, strings: Strings) {
    const texts = strings.editor.save;
    switch (session.status) {
      case "idle":
      case "conflict":
        return nothing;
      case "pending":
        return texts.pending;
      case "saving":
        return texts.saving;
      case "saved":
        return texts.saved;
      case "error":
        return html`<span class="err"
            >${fill(texts.error, { reason: texts.reasons[session.errorCode ?? "connection"] })}</span
          >
          <button
            class="btn link"
            @click=${() => {
              session.retry();
            }}
          >
            ${texts.retry}
          </button>`;
    }
  }

  #noPlan(
    hass: HomeAssistant,
    strings: Strings,
    room: RoomInfo,
    session: EditSession,
    limits: Limits,
    readonly: boolean,
  ) {
    return html`<div class="notice">
      <span>${fill(strings.editor.no_plan, { room: room.name })}</span>
      ${
        readonly
          ? nothing
          : html`<button
              class="btn primary"
              @click=${() => {
                const current = currentSetpoint(hass, room) ?? 200;
                const value = Math.min(
                  limits.maxTenths,
                  Math.max(
                    limits.minTenths,
                    Math.round(current / limits.stepTenths) * limits.stepTenths,
                  ),
                );
                const day: Day = [{ minute: 0, tenths: value }];
                session.edit([day, day, day, day, day, day, day]);
              }}
            >
              ${strings.editor.create_plan}
            </button>`
      }
    </div>`;
  }

  #limits(hass: HomeAssistant, room: RoomInfo, config: ScheduleCardConfig): Limits {
    const numbers = (name: string) =>
      room.climate
        .map((id) => hass.states[id]?.attributes[name])
        .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    const mins = numbers("min_temp");
    const maxs = numbers("max_temp");
    return {
      minTenths: Math.max(
        MIN_TENTHS,
        mins.length > 0 ? toTenths(Math.max(...mins)) : DEFAULT_LIMITS.low,
      ),
      maxTenths: Math.min(
        MAX_TENTHS,
        maxs.length > 0 ? toTenths(Math.min(...maxs)) : DEFAULT_LIMITS.high,
      ),
      snapMinutes: config.snap_minutes,
      stepTenths: toTenths(config.temp_step),
    };
  }

  #toast(message: string): void {
    this.dispatchEvent(
      new CustomEvent("hass-notification", { detail: { message }, bubbles: true, composed: true }),
    );
  }

  static override styles = [
    tokens,
    controls,
    css`
      :host {
        display: block;
      }
      .wrap {
        container-type: inline-size;
      }
      .card-in {
        padding: 16px;
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 14px;
      }
      .loading {
        min-height: 120px;
      }
      .roomlist {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .rbtn {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        border: 1px solid var(--tp-line);
        background: var(--tp-surface);
        border-radius: 10px;
        padding: 6px 11px;
        cursor: pointer;
        font-size: 13px;
        font-weight: 500;
      }
      .rbtn:hover {
        border-color: var(--tp-muted);
      }
      .rbtn[aria-checked="true"] {
        border-color: var(--rc);
        box-shadow: inset 0 0 0 1.5px var(--rc);
        font-weight: 600;
      }
      .rbtn .tv {
        font-size: 12px;
        color: var(--tp-muted);
        font-variant-numeric: tabular-nums;
      }
      .dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: var(--rc);
        flex: none;
        display: inline-block;
      }
      .status {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 4px 14px;
        padding: 10px 12px;
        background: var(--tp-surface-2);
        border-radius: var(--tp-radius);
      }
      .status .big {
        font-size: 24px;
        font-weight: 500;
        letter-spacing: -0.02em;
        font-variant-numeric: tabular-nums;
      }
      .status .it {
        font-size: 13px;
        color: var(--tp-muted);
      }
      .status .it b {
        color: var(--tp-ink);
        font-weight: 600;
      }
      .status .ents {
        font-size: 12px;
        overflow-wrap: anywhere;
      }
      .pill {
        font-size: 11px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 99px;
        white-space: nowrap;
        background: var(--tp-surface);
        color: var(--tp-muted);
        align-self: center;
      }
      .pill.on {
        background: color-mix(in srgb, var(--tp-heat) 14%, transparent);
        color: var(--tp-heat);
      }
      .obs {
        margin-top: -8px;
      }
      .dayline {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 4px 10px;
        margin-bottom: -6px;
      }
      .dayline h3 {
        font-size: 16px;
      }
      .dayline h3::first-letter {
        text-transform: uppercase;
      }
      .save {
        margin-left: auto;
        font-size: 12.5px;
        color: var(--tp-muted);
      }
      .save .err {
        color: var(--error-color, #db4437);
      }
      .hint {
        margin: 0;
        color: var(--tp-muted);
        font-size: 12.5px;
        max-width: 70ch;
      }
      .hint .touch {
        display: none;
      }
      .bottom {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        grid-template-areas: "week" "points" "copy";
        gap: 14px;
        align-items: start;
      }
      .b-points {
        grid-area: points;
      }
      .b-week {
        grid-area: week;
      }
      .b-copy {
        grid-area: copy;
      }
      .plist {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 4px;
      }
      .prow {
        display: grid;
        grid-template-columns: 10px auto minmax(0, 1fr) auto;
        gap: 8px;
        align-items: center;
        padding: 4px 6px;
        border-radius: 9px;
      }
      .prow.sel {
        background: var(--tp-surface-2);
      }
      .sw {
        width: 10px;
        height: 26px;
        border-radius: 3px;
      }
      input[type="time"],
      input[inputmode="decimal"] {
        background: var(--tp-surface);
        border: 1px solid var(--tp-line);
        border-radius: 8px;
        padding: 5px 8px;
        font-variant-numeric: tabular-nums;
      }
      /* Native time inputs size themselves; "06:00" and "06:00 AM" need different widths. */
      input:disabled {
        opacity: 0.6;
      }
      .num {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      .num input {
        width: 4.4em;
        text-align: center;
      }
      .ib {
        border: 1px solid var(--tp-line);
        background: var(--tp-surface);
        border-radius: 8px;
        width: 30px;
        height: 30px;
        cursor: pointer;
        display: grid;
        place-items: center;
        line-height: 1;
        flex: none;
      }
      .ib:hover {
        border-color: var(--tp-muted);
      }
      .ib.del {
        color: var(--tp-muted);
      }
      .ib.del:hover {
        color: var(--error-color, #db4437);
        border-color: var(--error-color, #db4437);
      }
      .ib:disabled {
        visibility: hidden;
      }
      @container (min-width: 620px) {
        .bottom {
          grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
          grid-template-areas: "points week" "points copy";
        }
      }
      @media (pointer: coarse) {
        .hint .touch {
          display: inline;
        }
        .hint .fine {
          display: none;
        }
        .ib {
          width: 38px;
          height: 38px;
          border-radius: 10px;
          font-size: 17px;
        }
        input[type="time"],
        input[inputmode="decimal"] {
          font-size: 16px;
          padding: 7px 8px;
        }
        .rbtn {
          padding: 8px 12px;
        }
      }
      @container (max-width: 439px) {
        .card-in {
          padding: 12px;
          gap: 12px;
        }
        .box {
          padding: 10px;
        }
        .prow {
          grid-template-columns: auto minmax(0, 1fr) auto;
          gap: 4px;
          padding: 4px 2px;
        }
        .prow .sw {
          display: none;
        }
        .prow input[type="time"] {
          width: auto;
          min-width: 0;
        }
        .num {
          gap: 3px;
        }
        .num input {
          width: 3.6em;
        }
        .ib.del {
          width: 32px;
        }
        .status .big {
          font-size: 21px;
        }
      }
      /* Very narrow cards (and 12-hour clocks, "06:00 AM"): the value goes to a second line. */
      @container (max-width: 359px) {
        .prow {
          grid-template-columns: minmax(0, 1fr) auto;
          grid-template-areas: "time del" "num num";
          row-gap: 6px;
        }
        .prow .t {
          grid-area: time;
          width: 100%;
        }
        .prow .num {
          grid-area: num;
        }
        .prow .del {
          grid-area: del;
        }
      }
    `,
  ];
}

/** Rooms the card shows, in the card's order when it lists them. */
export function visibleRooms(info: Info, config: ScheduleCardConfig): RoomInfo[] {
  if (config.rooms === undefined) {
    return info.rooms;
  }
  return config.rooms.flatMap((key) => info.rooms.filter((room) => room.key === key));
}

function nowIn(tz: Zone, at: number): Now {
  const date = localDateOf(at, tz);
  const wall = tz.wallMs(at);
  return {
    day: weekdayOf(date),
    minute: Math.floor((wall - Date.UTC(date.year, date.month - 1, date.day)) / 60_000),
  };
}

/** "at 06:00", "tomorrow at 06:00" or "on Monday at 06:00", in the server's time zone. */
function whenLabel(
  at: number,
  tz: Zone,
  nowAt: number,
  strings: Strings,
  locale: string,
  hour12: boolean,
): string {
  const date = localDateOf(at, tz);
  const target = nowIn(tz, at);
  const time = formatMinute(target.minute, locale, hour12);
  const today = localDateOf(nowAt, tz);
  if (sameDate(date, today)) {
    return fill(strings.status.today_at, { time });
  }
  if (sameDate(date, addDays(today, 1))) {
    return fill(strings.status.tomorrow_at, { time });
  }
  return fill(strings.status.weekday_at, { day: strings.days.on[target.day] ?? "", time });
}

function sameDate(a: { year: number; month: number; day: number }, b: typeof a): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

function numericState(hass: HomeAssistant, entityId: string): number | null {
  const value = Number(hass.states[entityId]?.state);
  return Number.isFinite(value) && hass.states[entityId]?.state !== "" ? value : null;
}

/** The room temperature: its sensor, or the first climate entity's own measurement. */
export function measuredTenths(hass: HomeAssistant, room: RoomInfo): number | null {
  if (room.temperature !== null) {
    const value = numericState(hass, room.temperature);
    return value === null ? null : toTenths(value);
  }
  for (const id of room.climate) {
    const value = hass.states[id]?.attributes["current_temperature"];
    if (typeof value === "number" && Number.isFinite(value)) {
      return toTenths(value);
    }
  }
  return null;
}

/** Whether the room heats now; null when nothing reports it. */
export function isHeating(hass: HomeAssistant, room: RoomInfo): boolean | null {
  if (room.heating !== null) {
    const state = hass.states[room.heating]?.state;
    return state === "on" ? true : state === "off" ? false : null;
  }
  const actions = room.climate
    .map((id) => hass.states[id]?.attributes["hvac_action"])
    .filter((a) => typeof a === "string");
  return actions.length === 0 ? null : actions.includes("heating");
}

function currentSetpoint(hass: HomeAssistant, room: RoomInfo): number | null {
  const first = room.climate[0];
  const value = first === undefined ? undefined : hass.states[first]?.attributes["temperature"];
  return typeof value === "number" && Number.isFinite(value) ? toTenths(value) : null;
}

if (!customElements.get(CARD_TYPE)) {
  customElements.define(CARD_TYPE, ScheduleCard);
}

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-schedule-card": ScheduleCard;
  }
}
