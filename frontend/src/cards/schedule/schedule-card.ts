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
  formatNumber,
  formatStep,
  parseDecimal,
  parseTimeInput,
  timeInputValue,
} from "../../core/format";
import { displayRange, type ValueRange } from "../../core/geometry";
import { type Day, MAX_TENTHS, MIN_TENTHS, type Week, type Weekday } from "../../core/schedule";
import { toTenths } from "../../core/temps";
import { zone } from "../../core/zoned";
import type { Info, RoomData, RoomInfo } from "../../data/api";
import { type HomeAssistant, uses12HourClock } from "../../data/hass";
import { EditSession } from "../../data/session";
import { storeFor, type TermoplanStore } from "../../data/store";
import { fill, type Strings, stringsFor } from "../../i18n";
import "../../ui/day-chart";
import type { DayChart, MoveDetail, NudgeDetail } from "../../ui/day-chart";
import { closeOnBackdrop, helpButton, helpDialog, openDialog, popupStyles } from "../../ui/popups";
import { controls, roomControls, tokens } from "../../ui/styles";
import "../../ui/week-strip";
import { API_VERSION } from "../../version";
import { currentSetpoint, type Now, nowIn, roomChip, versionNotice, visibleRooms } from "../shared";
import { CARD_TYPE, parseConfig, type ScheduleCardConfig } from "./config";
import { define } from "../../ui/define";

const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const CLOCK_MS = 30_000;
const DEFAULT_LIMITS = { low: 50, high: 300 };

export class ScheduleCard extends LitElement {
  @state() private config: ScheduleCardConfig | undefined;
  @state() private room: string | null = null;
  @state() private day: Weekday | null = null;
  @state() private selected: number | null = null;
  @state() private copyTargets: ReadonlySet<Weekday> = new Set();
  /** The day being dragged and the value range frozen at drag start. */
  @state() private drag: { day: Day; range: ValueRange } | null = null;
  @state() private now = Date.now();
  /** Rooms with a control switch request on its way: their switch waits for the answer. */
  @state() private controlPending: ReadonlySet<string> = new Set();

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
    const state = store?.state;
    if (store === undefined || state === undefined || state.status === "loading") {
      return this.#frame(config, html`<div class="loading" aria-busy="true"></div>`);
    }
    if (state.status === "error") {
      return this.#frame(
        config,
        html`<div class="notice error">${strings.errors[state.error]}</div>`,
      );
    }
    const rooms = visibleRooms(state.info, config.rooms);
    const first = rooms[0];
    if (first === undefined) {
      return this.#frame(config, html`<div class="notice warn">${strings.errors.no_rooms}</div>`);
    }
    // The room chosen in the card, else the configured one, else the first.
    const room =
      rooms.find((r) => r.key === this.room) ??
      rooms.find((r) => r.key === config.default_room) ??
      first;
    const data = state.rooms.get(room.key);
    if (data === undefined) {
      // The integration listed the room but sent no state for it: a protocol mismatch.
      return this.#frame(
        config,
        html`<div class="notice warn">
          ${fill(strings.errors.unknown_room, { room: room.key })}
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
        { on: data.control, store },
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
    control: { readonly on: boolean; readonly store: TermoplanStore },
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
    const dayName = strings.days.long[day];

    return html`
      ${versionNotice(info, strings)}
      <div class="topline">
        ${this.#roomList(hass, info, rooms, room, strings)}
        <span class="save" role="status">${this.#saveStatus(session, strings)}</span>
        ${helpButton(strings.common.help, () => {
          openDialog(this.renderRoot, "dialog.help");
        })}
      </div>
      ${this.#controlRow(strings, info, room, control, readonly)}
      ${info.observation_only ? html`<div class="sub obs">${strings.editor.observation}</div>` : nothing}
      ${!info.can_edit ? html`<div class="notice">${strings.editor.read_only}</div>` : nothing}
      ${this.#conflictNotice(session, strings)}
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
      ${helpDialog(
        strings.common.help,
        strings.common.close,
        html`${readonly ? nothing : html`<p><span class="fine">${strings.editor.hint_fine}</span><span class="touch">${strings.editor.hint_touch}</span></p>`}
          <p>${strings.editor.week_hint}</p>`,
      )}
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
      <div class="bottom">
        ${this.#pointList(strings, shown, limits, readonly, locale, apply)}
        <div class="box b-week">
          <div class="box-head">
            <h3>
              ${fill(strings.editor.week_title, {
                day: day === now.day ? fill(strings.editor.today, { day: dayName }) : dayName,
              })}
            </h3>
            ${
              readonly
                ? nothing
                : html`<button
                    class="btn copy-open"
                    @click=${() => {
                      this.copyTargets = new Set();
                      openDialog(this.renderRoot, "dialog.copy");
                    }}
                  >
                    ${strings.editor.copy_open}
                  </button>`
            }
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
      </div>
      ${readonly ? nothing : this.#copyDialog(strings, week, day, session)}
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
                class="btn add"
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

  #copyDialog(strings: Strings, week: Week, day: Weekday, session: EditSession) {
    const pick = (days: readonly Weekday[]) => {
      this.copyTargets = new Set(days.filter((d) => d !== day));
    };
    const close = () => {
      this.renderRoot.querySelector<HTMLDialogElement>("dialog.copy")?.close();
    };
    return html`<dialog class="tp copy" aria-labelledby="copy-title" @click=${closeOnBackdrop}>
      <div class="dlg">
        <h3 id="copy-title">${strings.days.copy_from[day]}</h3>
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
        <div class="actions">
          <button class="btn cancel" @click=${close}>${strings.editor.cancel}</button>
          <button
            class="btn primary"
            ?disabled=${this.copyTargets.size === 0}
            @click=${() => {
              const targets = WEEKDAYS.filter((d) => this.copyTargets.has(d));
              session.edit(copyDay(week, day, targets));
              this.copyTargets = new Set();
              close();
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
      </div>
    </dialog>`;
  }

  #roomList(
    hass: HomeAssistant,
    info: Info,
    rooms: readonly RoomInfo[],
    current: RoomInfo,
    strings: Strings,
  ) {
    return html`<div class="roomlist" role="radiogroup" aria-label=${strings.editor.rooms_label}>
      ${rooms.map((room) =>
        roomChip(hass, info, strings, room, {
          mode: "radio",
          selected: room.key === current.key,
          onClick: () => {
            this.#sessions.get(current.key)?.flush();
            this.room = room.key;
            this.selected = null;
            this.copyTargets = new Set();
          },
        }),
      )}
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
            >${fill(texts.error, { reason: texts.reasons[session.errorCode] })}</span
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

  /**
   * The room's Control switch, the same as its switch entity in Home Assistant. Integrations
   * before 1.1.0 do not say who may switch it, and get no switch.
   */
  #controlRow(
    strings: Strings,
    info: Info,
    room: RoomInfo,
    { on, store }: { readonly on: boolean; readonly store: TermoplanStore },
    readonly: boolean,
  ): TemplateResult | typeof nothing {
    if (info.can_control === undefined) {
      return nothing;
    }
    const s = strings.editor;
    const allowed = !readonly && info.can_control.includes(room.key);
    const pending = this.controlPending.has(room.key);
    const hint =
      info.can_edit && !allowed
        ? s.control_denied
        : !on
          ? s.control_off
          : info.observation_only
            ? s.control_paused
            : s.control_on;
    // While a request is pending the switch stays focusable (aria-disabled, not disabled), so
    // keyboard focus is not lost; clicks are ignored until the answer.
    return html`<div class="ctl">
      <button
        id="ctl-switch"
        class="switch"
        role="switch"
        aria-checked=${on ? "true" : "false"}
        aria-describedby="ctl-hint"
        aria-disabled=${pending ? "true" : "false"}
        aria-busy=${pending ? "true" : "false"}
        ?disabled=${!allowed}
        @click=${() => {
          if (!pending) {
            void this.#setControl(store, strings, room, !on);
          }
        }}
      >
        <span class="knob"></span>
      </button>
      <label class="ctl-label" for="ctl-switch">${s.control_label}</label>
      <span id="ctl-hint" class="sub">${hint}</span>
    </div>`;
  }

  async #setControl(
    store: TermoplanStore,
    strings: Strings,
    room: RoomInfo,
    enabled: boolean,
  ): Promise<void> {
    this.controlPending = new Set([...this.controlPending, room.key]);
    const result = await store.setControl(room.key, enabled);
    this.controlPending = new Set([...this.controlPending].filter((key) => key !== room.key));
    if (!result.ok) {
      this.#toast(
        fill(strings.editor.control_failed, {
          room: room.name,
          reason: strings.editor.control_reasons[result.code],
        }),
      );
    }
  }

  #toast(message: string): void {
    this.dispatchEvent(
      new CustomEvent("hass-notification", { detail: { message }, bubbles: true, composed: true }),
    );
  }

  static override styles = [
    tokens,
    controls,
    roomControls,
    popupStyles,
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
      .obs {
        margin-top: -8px;
      }
      .ctl {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 10px;
      }
      .ctl-label {
        font-weight: 500;
        cursor: pointer;
      }
      .ctl .sub {
        flex-basis: 100%;
      }
      @container (min-width: 520px) {
        .ctl .sub {
          flex-basis: auto;
        }
      }
      .switch {
        position: relative;
        flex: none;
        width: 36px;
        height: 20px;
        padding: 0;
        border: 0;
        border-radius: 10px;
        /* Off must stay visible on the card: muted, not the faint divider colour. */
        background: var(--tp-muted);
        cursor: pointer;
        transition: background-color 0.15s;
      }
      /* A larger hit area than the 36 × 20 track. */
      .switch::before {
        content: "";
        position: absolute;
        inset: -6px -4px;
      }
      .switch[aria-disabled="true"] {
        cursor: progress;
      }
      .switch[aria-checked="true"] {
        background: var(--tp-accent);
      }
      .switch:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .switch .knob {
        position: absolute;
        top: 2px;
        left: 2px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
        transition: transform 0.15s;
      }
      .switch[aria-checked="true"] .knob {
        transform: translateX(16px);
      }
      .save {
        /* A long error wraps instead of squeezing the room chips. */
        flex: 0 1 auto;
        max-width: 45%;
        padding-top: 7px;
        text-align: right;
        font-size: 12.5px;
        color: var(--tp-muted);
      }
      /* Kept in the page for screen readers, but without a gap while there is nothing to say. */
      .save:empty {
        display: none;
      }
      .save .err {
        color: var(--error-color, #db4437);
      }
      .bottom {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        grid-template-areas: "week" "points";
        gap: 14px;
        align-items: start;
      }
      .b-points {
        grid-area: points;
      }
      .b-week {
        grid-area: week;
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
          grid-template-areas: "points week";
        }
      }
      @media (pointer: coarse) {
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

define(CARD_TYPE, ScheduleCard);

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-schedule-card": ScheduleCard;
  }
}
