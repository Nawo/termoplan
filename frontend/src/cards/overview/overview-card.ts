/**
 * Card 2: the overview (`custom:termoplan-overview-card`). One day of the chosen rooms on one
 * time axis: setpoint (thick, dashed where set by hand), measured temperature (thin) and heating
 * (a glow in the room's colour). The tiles choose the rooms; the day's numbers and events follow.
 *
 * History comes from `termoplan/history` for exactly what is on screen; today's data is
 * refreshed every minute and any plan change (a new revision) refetches at once.
 */

import { css, html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";
import { state } from "lit/decorators.js";
import { styleMap } from "lit/directives/style-map.js";

import { roomColor } from "../../core/colors";
import { formatMinute, formatTenths } from "../../core/format";
import {
  clipIntervals,
  dayBounds,
  heatingMinutes,
  heatingStarts,
  houseSegments,
  meanDeviation,
  planAt,
} from "../../core/history";
import { addDays, localDateOf, weekdayOf, zone, type Zone } from "../../core/zoned";
import type { Info, RoomData, RoomInfo } from "../../data/api";
import { type HomeAssistant, uses12HourClock } from "../../data/hass";
import {
  fetchHistory,
  type HistoryRequest,
  type HistoryResult,
  type LogEvent,
  type RoomHistory,
} from "../../data/history";
import { storeFor, type TermoplanStore } from "../../data/store";
import { fill, type Strings, stringsFor } from "../../i18n";
import "../../ui/house-chart";
import type { HouseRow } from "../../ui/house-chart";
import { helpButton, helpPanel, popupStyles } from "../../ui/popups";
import { controls, roomControls, tokens } from "../../ui/styles";
import {
  isHeating,
  measuredTenths,
  nowIn,
  versionNotice,
  visibleRooms,
  whenLabel,
} from "../shared";
import { OVERVIEW_TYPE, type OverviewConfig, parseOverviewConfig } from "./config";
import { define } from "../../ui/define";

/** The clock ticks this often so "now" moves and today's data stays current. */
const CLOCK_MS = 30_000;
/** Data that includes "now" is refetched after this long. */
const REFRESH_MS = 60_000;
const DAY_OFFSETS = [-6, -5, -4, -3, -2, -1, 0, 1] as const;
/** Roughly this many measurement points per room and day. */
const MEASURED_POINTS = 300;
// One result per day on offer; a plan change starts the set afresh.
const CACHE_SIZE = DAY_OFFSETS.length;
/** Events listed before "Show all", and the most "Show all" lists. */
const EVENTS_FIRST = 8;
const EVENTS_MAX = 100;

interface Loaded {
  readonly result: HistoryResult;
  readonly fetchedAt: number;
}

interface Wanted {
  readonly key: string;
  /** Start of the day; results for the same day are shown while a newer one loads. */
  readonly day: string;
  readonly request: HistoryRequest;
}

export class OverviewCard extends LitElement {
  @state() private config: OverviewConfig | undefined;
  @state() private dayOffset = 0;
  @state() private helpOpen = false;
  /** Rooms drawn on the chart; null until the user changes the configured choice. */
  @state() private chosen: ReadonlySet<string> | null = null;
  @state() private allEvents = false;
  @state() private now = Date.now();

  #hass: HomeAssistant | undefined;
  #store: TermoplanStore | undefined;
  #unsubscribe: (() => void) | undefined;
  #clock: ReturnType<typeof setInterval> | undefined;
  readonly #loaded = new Map<string, Loaded>();
  readonly #pending = new Set<string>();

  static getStubConfig(): Record<string, unknown> {
    return { type: `custom:${OVERVIEW_TYPE}` };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(`${OVERVIEW_TYPE}-editor`);
  }

  setConfig(config: unknown): void {
    this.config = parseOverviewConfig(config);
    this.chosen = null;
  }

  set hass(hass: HomeAssistant) {
    this.#hass = hass;
    this.#connect();
    this.requestUpdate();
  }

  getCardSize(): number {
    return 10;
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
  }

  #connect(): void {
    if (this.#hass === undefined || !this.isConnected || this.#unsubscribe !== undefined) {
      return;
    }
    this.#store = storeFor(this.#hass.connection);
    this.#unsubscribe = this.#store.subscribe(() => {
      this.requestUpdate();
    });
  }

  protected override updated(changed: PropertyValues): void {
    super.updated(changed);
    const state = this.#store?.state;
    if (state?.status === "ready" && this.config !== undefined) {
      this.#load(
        this.#wanted(state.info, visibleRooms(state.info, this.config.rooms), state.rooms),
      );
    }
  }

  /** The rooms drawn on the chart: the user's choice, else the configured one, else all. */
  #shown(rooms: readonly RoomInfo[]): Set<string> {
    const keys = new Set(rooms.map((r) => r.key));
    const wanted = this.chosen ?? new Set(this.config?.chart_rooms ?? keys);
    const shown = new Set([...wanted].filter((key) => keys.has(key)));
    return shown.size > 0 ? shown : keys;
  }

  /**
   * The history of the chosen day for every room with a tile, so choosing rooms needs no
   * request. A new plan revision changes the key, so a plan change refetches at once.
   */
  #wanted(info: Info, rooms: readonly RoomInfo[], data: ReadonlyMap<string, RoomData>): Wanted {
    const revisions = rooms.map((r) => String(data.get(r.key)?.schedule?.rev ?? 0)).join(",");
    const tz = zone(info.time_zone);
    const [start, end] = dayBounds(addDays(localDateOf(this.now, tz), this.dayOffset), tz);
    const day = String(start);
    return {
      key: `${day}|${rooms.map((r) => r.key).join(",")}|${revisions}`,
      day,
      request: { start, end, rooms: rooms.map((r) => r.key), measuredPoints: MEASURED_POINTS },
    };
  }

  #load(wanted: Wanted): void {
    const loaded = this.#loaded.get(wanted.key);
    const { start, end } = wanted.request;
    // A failed request is retried like data of today. A past day no longer changes, and a
    // future day is only the plan, which a new revision (part of the key) refetches.
    const fresh =
      loaded !== undefined &&
      (this.now - loaded.fetchedAt < REFRESH_MS ||
        (loaded.result.ok && (end <= loaded.fetchedAt || start >= loaded.fetchedAt)));
    const hass = this.#hass;
    if (fresh || this.#pending.has(wanted.key) || hass === undefined) {
      return;
    }
    this.#pending.add(wanted.key);
    void fetchHistory(hass.connection, wanted.request).then((result) => {
      this.#pending.delete(wanted.key);
      this.#loaded.delete(wanted.key);
      this.#loaded.set(wanted.key, { result, fetchedAt: Date.now() });
      // Maps iterate in insertion order, so the first keys are the oldest results.
      for (const key of [...this.#loaded.keys()].slice(0, -CACHE_SIZE)) {
        this.#loaded.delete(key);
      }
      this.requestUpdate();
    });
  }

  protected override render(): TemplateResult | typeof nothing {
    const hass = this.#hass;
    const config = this.config;
    if (hass === undefined || config === undefined) {
      return nothing;
    }
    const strings = stringsFor(hass.locale.language);
    const state = this.#store?.state;
    const head = html`<div class="card-head">
      <h2>${config.title ?? strings.overview.title}</h2>
      ${helpButton(this.helpOpen, strings.overview.help, () => {
        this.helpOpen = !this.helpOpen;
      })}
    </div>`;
    if (state === undefined || state.status === "loading") {
      return this.#frame(
        html`${head}
          <div class="loading" aria-busy="true"></div>`,
      );
    }
    if (state.status === "error") {
      return this.#frame(
        html`${head}
          <div class="notice error">${strings.errors[state.error]}</div>`,
      );
    }
    const rooms = visibleRooms(state.info, config.rooms);
    if (rooms.length === 0) {
      return this.#frame(
        html`${head}
          <div class="notice warn">${strings.errors.no_rooms}</div>`,
      );
    }
    const context: Context = {
      hass,
      strings,
      info: state.info,
      rooms,
      data: state.rooms,
      tz: zone(state.info.time_zone),
      locale: hass.locale.language,
      hour12: uses12HourClock(hass.locale),
    };
    const wanted = this.#wanted(state.info, rooms, state.rooms);
    const loaded = this.#loaded.get(wanted.key) ?? this.#latest(wanted.day);
    return this.#frame(
      html`${head} ${versionNotice(state.info, strings)} ${this.#day(context, loaded)}`,
    );
  }

  /** While new data loads, keep showing the last result for the same day. */
  #latest(day: string): Loaded | undefined {
    return [...this.#loaded.entries()].reverse().find(([key]) => key.startsWith(`${day}|`))?.[1];
  }

  #frame(content: TemplateResult): TemplateResult {
    return html`<ha-card
      ><div class="wrap"><div class="card-in">${content}</div></div></ha-card
    >`;
  }

  /** What to show instead of the chart while there is no history to draw. */
  #historyNotice(strings: Strings, loaded: Loaded | undefined): TemplateResult {
    if (loaded === undefined || loaded.result.ok) {
      return html`<div class="notice">${strings.overview.loading}</div>`;
    }
    const text =
      loaded.result.error === "recorder_unavailable"
        ? strings.overview.recorder_unavailable
        : strings.overview.history_failed;
    return html`<div class="notice error">${text}</div>`;
  }

  #day(c: Context, loaded: Loaded | undefined): TemplateResult {
    const s = c.strings.overview;
    const date = addDays(localDateOf(this.now, c.tz), this.dayOffset);
    const [start, end] = dayBounds(date, c.tz);
    const history = loaded?.result.ok === true ? loaded.result.history : null;
    const shownKeys = this.#shown(c.rooms);
    const shown = c.rooms.filter((r) => shownKeys.has(r.key));
    const colorOf = (room: RoomInfo) => roomColor(room.color, c.info.rooms.indexOf(room));
    const rows: HouseRow[] =
      history === null
        ? []
        : shown.map((room) => {
            const data = history.rooms[room.key];
            return {
              key: room.key,
              name: room.name,
              color: colorOf(room),
              segments: houseSegments(
                data?.setpoint ?? [],
                data?.plan ?? [],
                start,
                end,
                // The server's "now", like the measurements, not the browser's clock.
                Math.min(history.now, end),
              ),
              heating: clipIntervals(data?.heating ?? [], start, end),
              measured: data?.measured ?? [],
            };
          });
    const longDay = c.strings.days.long[weekdayOf(date)];
    const dateText = `${String(date.day)}.${String(date.month).padStart(2, "0")}`;
    const note =
      this.dayOffset === 1
        ? fill(s.note_tomorrow, { day: longDay, date: dateText })
        : this.dayOffset === 0
          ? s.note_today
          : fill(s.note_past, { day: longDay, date: dateText });

    return html`
      ${helpPanel(
        this.helpOpen,
        html`<p>${note}</p>
          <p>
            <span class="fine">${s.hint_fine}</span><span class="touch">${s.hint_touch}</span>
          </p>`,
      )}
      <div class="tiles">
        ${c.rooms.map((room) => this.#tile(c, room, shownKeys.has(room.key)))}
      </div>
      ${
        history === null
          ? this.#historyNotice(c.strings, loaded)
          : html`<termoplan-house-chart
              .rows=${rows}
              .strings=${c.strings}
              .tz=${c.tz}
              .start=${start}
              .end=${end}
              .now=${this.now}
              .dataEnd=${history.now}
              .locale=${c.locale}
              .hour12=${c.hour12}
            ></termoplan-house-chart>`
      }
      <div class="chartfoot">
        <div class="legend">
          <span><i class="lg-sp"></i>${s.legend_setpoint}</span>
          <span><i class="lg-man"></i>${s.legend_manual}</span>
          <span><i class="lg-meas"></i>${s.legend_measured}</span>
          <span><i class="lg-glow"></i>${s.legend_glow}</span>
        </div>
        <div class="seg days" role="group" aria-label=${s.day_label}>
          ${DAY_OFFSETS.map((offset) => {
            const day = addDays(localDateOf(this.now, c.tz), offset);
            const label =
              offset === 0
                ? s.today
                : offset === 1
                  ? s.tomorrow
                  : c.strings.days.short[weekdayOf(day)];
            return html`<button
              aria-pressed=${offset === this.dayOffset ? "true" : "false"}
              title="${c.strings.days.long[weekdayOf(day)]} ${String(day.day)}.${String(day.month).padStart(2, "0")}"
              @click=${() => {
                this.dayOffset = offset;
                this.allEvents = false;
              }}
            >
              ${label}
            </button>`;
          })}
        </div>
      </div>
      ${
        history === null
          ? nothing
          : html`<div class="below">
              ${this.#stats(c, shown, history.rooms, start, Math.min(end, history.now), colorOf)}
              ${this.#events(c, shown, history.rooms, colorOf)}
            </div>`
      }
    `;
  }

  #tile(c: Context, room: RoomInfo, shown: boolean): TemplateResult {
    const s = c.strings.overview;
    const data = c.data.get(room.key);
    const measured = measuredTenths(c.hass, room);
    const heating = isHeating(c.hass, room);
    const target =
      data === undefined || data.planned === null
        ? ""
        : fill(s.target, { value: formatTenths(data.planned, c.locale) }) +
          (data.next === null
            ? ""
            : ` · ${fill(s.then, {
                value: formatTenths(data.next.tenths, c.locale),
                when: whenLabel(data.next.at, c.tz, this.now, c.strings, c.locale, c.hour12),
              })}`);
    return html`<button
      class="tile"
      aria-pressed=${shown ? "true" : "false"}
      style=${styleMap({ "--rc": roomColor(room.color, c.info.rooms.indexOf(room)) })}
      title=${fill(s.toggle_room, { room: room.name })}
      @click=${() => {
        this.#toggle(room.key, c.rooms);
      }}
    >
      <span class="row"
        ><span class="name"><i class="dot"></i><span>${room.name}</span></span
        >${
          heating === null
            ? nothing
            : html`<span class="pill ${heating ? "on" : ""}"
                >${heating ? s.heating_on : s.heating_off}</span
              >`
        }</span
      >
      <span class="t">${measured === null ? "—" : formatTenths(measured, c.locale)}</span>
      <span class="m">${target}</span>
    </button>`;
  }

  #stats(
    c: Context,
    rooms: readonly RoomInfo[],
    data: Readonly<Record<string, RoomHistory | undefined>>,
    start: number,
    until: number,
    colorOf: (room: RoomInfo) => string,
  ): TemplateResult {
    const s = c.strings.overview;
    const deviationText = (deviation: number | null) =>
      deviation === null
        ? "—"
        : `± ${new Intl.NumberFormat(c.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(deviation / 10)}°`;
    return html`<div class="box">
      <h3>${s.stats_title}</h3>
      <table class="stats">
        <thead>
          <tr>
            <th><span class="vh">${s.stat_room}</span></th>
            <th>${s.stat_heating}</th>
            <th>${s.stat_starts}</th>
            <th>${s.stat_deviation}</th>
            <th>${s.stat_overrides}</th>
          </tr>
        </thead>
        <tbody>
          ${rooms.map((room) => {
            const d = data[room.key];
            const plan = d?.plan ?? [];
            const minutes = Math.round(heatingMinutes(d?.heating ?? [], start, until));
            // Manual changes away from the plan in force at that moment.
            const overrides = (d?.events ?? []).filter((e) => {
              const value = e.data["new"];
              return (
                e.type === "manual_change" &&
                typeof value === "number" &&
                value !== planAt(plan, e.at)
              );
            }).length;
            return html`<tr>
              <th scope="row">
                <i class="dot" style=${styleMap({ "--rc": colorOf(room) })}></i>${room.name}
              </th>
              <td data-label=${s.stat_heating}>
                ${fill(s.duration, {
                  hours: Math.floor(minutes / 60),
                  minutes: String(minutes % 60).padStart(2, "0"),
                })}
              </td>
              <td data-label=${s.stat_starts}>${heatingStarts(d?.heating ?? [], start, until)}</td>
              <td data-label=${s.stat_deviation}>
                ${deviationText(meanDeviation(d?.measured ?? [], d?.setpoint ?? [], start, until))}
              </td>
              <td data-label=${s.stat_overrides}>${overrides}</td>
            </tr>`;
          })}
        </tbody>
      </table>
    </div>`;
  }

  #events(
    c: Context,
    rooms: readonly RoomInfo[],
    data: Readonly<Record<string, RoomHistory | undefined>>,
    colorOf: (room: RoomInfo) => string,
  ): TemplateResult {
    const s = c.strings.overview;
    const events = rooms
      .flatMap((room) => (data[room.key]?.events ?? []).map((event) => ({ room, event })))
      .sort((a, b) => b.event.at - a.event.at || b.event.id - a.event.id);
    const listed = events.slice(0, this.allEvents ? EVENTS_MAX : EVENTS_FIRST);
    return html`<div class="box">
      <h3>${s.events_title}</h3>
      <ul class="events">
        ${
          events.length === 0
            ? html`<li class="empty">${s.no_events}</li>`
            : listed.map(
                ({ room, event }) =>
                  html`<li>
                    <span class="when"
                      >${formatMinute(nowIn(c.tz, event.at).minute, c.locale, c.hour12)}</span
                    ><i class="dot" style=${styleMap({ "--rc": colorOf(room) })}></i
                    ><span><span class="vh">${room.name}: </span>${eventText(c, event)}</span>
                  </li>`,
              )
        }
      </ul>
      ${
        events.length > EVENTS_FIRST
          ? html`<button
              class="btn link more"
              @click=${() => {
                this.allEvents = !this.allEvents;
              }}
            >
              ${this.allEvents ? s.show_less : fill(s.show_more, { count: Math.min(events.length, EVENTS_MAX) })}
            </button>`
          : nothing
      }
    </div>`;
  }

  #toggle(key: string, rooms: readonly RoomInfo[]): void {
    const shown = this.#shown(rooms);
    if (shown.has(key)) {
      // The chart always shows at least one room.
      if (shown.size === 1) {
        return;
      }
      shown.delete(key);
    } else {
      shown.add(key);
    }
    this.chosen = shown;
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
        gap: 12px;
      }
      .loading {
        min-height: 160px;
      }
      .card-head {
        display: flex;
        gap: 10px 14px;
        align-items: center;
        justify-content: space-between;
      }
      h2 {
        font-weight: 500;
        font-size: 18px;
        margin: 0;
      }
      h3 {
        font-size: 14px;
        font-weight: 500;
        margin: 0 0 8px;
      }
      .dot {
        display: inline-block;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--rc);
        margin-right: 7px;
        flex: none;
      }
      .tiles {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .tile {
        display: grid;
        gap: 2px;
        text-align: left;
        background: var(--tp-surface);
        border: 1px solid var(--tp-line);
        border-radius: 11px;
        padding: 8px 10px;
        cursor: pointer;
        min-width: 0;
      }
      .tile[aria-pressed="true"] {
        border-color: var(--rc);
        box-shadow: inset 0 0 0 1px var(--rc);
      }
      .tile[aria-pressed="false"] {
        opacity: 0.55;
      }
      .tile .row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 4px 6px;
      }
      .tile .name {
        display: flex;
        align-items: center;
        font-weight: 600;
        font-size: 13px;
        min-width: 0;
      }
      .tile .name span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .tile .t {
        font-size: 19px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
      }
      .tile .m {
        font-size: 11.5px;
        color: var(--tp-muted);
        overflow-wrap: anywhere;
      }
      .tile .pill {
        /* A long room name pushes the badge to the next line instead of clipping it. */
        flex: none;
        background: var(--tp-surface-2);
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 14px;
        font-size: 12px;
        color: var(--tp-muted);
        align-items: center;
      }
      .legend i {
        display: inline-block;
        vertical-align: middle;
        margin-right: 6px;
      }
      .lg-sp {
        width: 20px;
        height: 0;
        border-top: 3px solid var(--tp-muted);
      }
      .lg-man {
        width: 20px;
        height: 0;
        border-top: 3px dashed var(--tp-muted);
      }
      .lg-meas {
        width: 20px;
        height: 0;
        border-top: 1.2px solid var(--tp-muted);
      }
      .lg-glow {
        width: 14px;
        height: 12px;
        border-radius: 2px;
        background: linear-gradient(
          color-mix(in srgb, var(--tp-cold) 22%, transparent) 50%,
          color-mix(in srgb, var(--tp-warm) 22%, transparent) 50%
        );
      }
      .chartfoot {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 12px;
      }
      .chartfoot .seg {
        margin-left: auto;
      }
      .help .touch {
        display: none;
      }
      .below {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 12px;
        align-items: start;
      }
      .stats {
        width: 100%;
        border-collapse: collapse;
        font-size: 13px;
        font-variant-numeric: tabular-nums;
      }
      .stats th,
      .stats td {
        padding: 4px 6px;
        text-align: right;
        white-space: nowrap;
      }
      .stats thead th {
        color: var(--tp-muted);
        font-weight: 400;
        font-size: 11.5px;
      }
      .stats tbody th {
        text-align: left;
        font-weight: 500;
        white-space: normal;
      }
      .stats tbody tr + tr {
        border-top: 1px solid var(--tp-line);
      }
      .events {
        display: grid;
        gap: 6px;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .events li {
        display: flex;
        align-items: baseline;
        gap: 0 8px;
        font-size: 13px;
      }
      .events .dot {
        margin: 0;
        align-self: center;
      }
      .events .when {
        color: var(--tp-muted);
        flex: none;
        min-width: 3.2em;
        font-variant-numeric: tabular-nums;
      }
      .events .empty {
        color: var(--tp-muted);
      }
      .more {
        margin-top: 8px;
      }
      @container (min-width: 520px) {
        .tiles {
          grid-template-columns: repeat(3, minmax(0, 1fr));
        }
      }
      @container (min-width: 820px) {
        .below {
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        }
      }
      @container (max-width: 439px) {
        .card-in {
          padding: 12px;
        }
        /* Narrow cards: each room becomes a block of labelled values. */
        .stats thead {
          display: none;
        }
        .stats,
        .stats tbody {
          display: block;
        }
        .stats tr {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 2px 10px;
          padding: 6px 0;
        }
        .stats tbody th {
          grid-column: 1 / -1;
          padding: 0;
        }
        .stats td {
          text-align: left;
          padding: 0;
        }
        .stats td::before {
          content: attr(data-label) ": ";
          color: var(--tp-muted);
        }
      }
      @media (pointer: coarse) {
        .help .touch {
          display: inline;
        }
        .help .fine {
          display: none;
        }
      }
    `,
  ];
}

interface Context {
  readonly hass: HomeAssistant;
  readonly strings: Strings;
  readonly info: Info;
  readonly rooms: readonly RoomInfo[];
  readonly data: ReadonlyMap<string, RoomData>;
  readonly tz: Zone;
  readonly locale: string;
  readonly hour12: boolean;
}

function eventText(c: Context, event: LogEvent): string {
  const s = c.strings.overview;
  const tenths = (name: string) => {
    const value = event.data[name];
    return typeof value === "number" ? formatTenths(value, c.locale) : "—";
  };
  const entity = typeof event.data["entity_id"] === "string" ? event.data["entity_id"] : "";
  switch (event.type) {
    case "manual_change":
      return fill(s.event_manual, { entity, old: tenths("old"), new: tenths("new") });
    case "command":
      return fill(event.data["hvac_mode"] === "heat" ? s.event_command_heat : s.event_command, {
        entity,
        value: tenths("tenths"),
      });
    case "command_failed":
      return fill(
        event.data["reason"] === "limited" ? s.event_command_limited : s.event_command_failed,
        { entity, value: tenths("tenths") },
      );
    case "override_ended": {
      const reason = event.data["reason"];
      const reasons: Readonly<Record<string, string>> = s.override_reasons;
      return fill(s.event_override_ended, {
        reason: (typeof reason === "string" ? reasons[reason] : undefined) ?? "",
      });
    }
    case "schedule_changed":
      return s.event_schedule;
    default:
      return event.data["enabled"] === true ? s.event_control_on : s.event_control_off;
  }
}

define(OVERVIEW_TYPE, OverviewCard);

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-overview-card": OverviewCard;
  }
}
