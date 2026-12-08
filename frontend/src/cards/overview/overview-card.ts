/**
 * Card 2: the overview (`custom:termoplan-overview-card`). "Whole house" shows every room's
 * setpoint and heating on one day; "Rooms" shows one room's plan against what really happened.
 *
 * History comes from `termoplan/history` for exactly what is on screen; today's data is
 * refreshed every minute and any plan change (a new revision) refetches at once.
 */

import { css, html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";
import { state } from "lit/decorators.js";
import { styleMap } from "lit/directives/style-map.js";

import { roomColor, temperatureColor } from "../../core/colors";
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
import { addDays, localDateOf, zone, type Zone } from "../../core/zoned";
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
import { dateLabel } from "../../ui/axis";
import "../../ui/house-chart";
import type { HouseRow } from "../../ui/house-chart";
import "../../ui/room-chart";
import type { Marker } from "../../ui/room-chart";
import { controls, roomControls, tokens } from "../../ui/styles";
import {
  isHeating,
  measuredTenths,
  nowIn,
  versionNotice,
  visibleRooms,
  whenLabel,
} from "../shared";
import {
  OVERVIEW_TYPE,
  type OverviewConfig,
  parseOverviewConfig,
  type Range,
  RANGES,
  RANGE_SPANS,
} from "./config";

const CLOCK_MS = 30_000;
/** Data that includes "now" is refetched after this long. */
const REFRESH_MS = 60_000;
const DAY_OFFSETS = [-6, -5, -4, -3, -2, -1, 0, 1] as const;
const MEASURED_POINTS = 720;
const CACHE_SIZE = 24;
/** The newest events listed under the room chart. */
const EVENTS_SHOWN = 50;

interface Loaded {
  readonly result: HistoryResult;
  readonly fetchedAt: number;
}

interface Wanted {
  readonly key: string;
  readonly request: HistoryRequest;
}

export class OverviewCard extends LitElement {
  @state() private config: OverviewConfig | undefined;
  @state() private tab: "house" | "rooms" = "house";
  @state() private dayOffset = 0;
  @state() private mode: "lines" | "heatmap" = "lines";
  @state() private hiddenRooms: ReadonlySet<string> = new Set();
  @state() private room: string | null = null;
  @state() private range: Range = "24h";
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
    const parsed = parseOverviewConfig(config);
    this.config = parsed;
    this.tab = parsed.default_view;
    this.mode = parsed.house_chart;
    this.range = parsed.history_range;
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
    const wanted = this.#wanted();
    if (wanted !== null) {
      this.#load(wanted);
    }
  }

  /** The history the current view needs, or null while the configuration is not known. */
  #wanted(): Wanted | null {
    const state = this.#store?.state;
    const config = this.config;
    if (state?.status !== "ready" || config === undefined) {
      return null;
    }
    const rooms = visibleRooms(state.info, config.rooms);
    const revisions = rooms
      .map((r) => String(state.rooms.get(r.key)?.schedule?.rev ?? 0))
      .join(",");
    const tz = zone(state.info.time_zone);
    if (this.tab === "house") {
      const [start, end] = dayBounds(addDays(localDateOf(this.now, tz), this.dayOffset), tz);
      return {
        key: `house|${String(start)}|${rooms.map((r) => r.key).join(",")}|${revisions}`,
        request: { start, end, rooms: rooms.map((r) => r.key), measuredPoints: 0 },
      };
    }
    const room = this.#currentRoom(rooms);
    if (room === undefined) {
      return null;
    }
    // Not rounded down: a state recorded within the current minute must be included.
    const end = this.now;
    return {
      key: `rooms|${room.key}|${this.range}|${revisions}`,
      request: {
        start: end - RANGE_SPANS[this.range].ms,
        end,
        rooms: [room.key],
        measuredPoints: MEASURED_POINTS,
      },
    };
  }

  #load(wanted: Wanted): void {
    const loaded = this.#loaded.get(wanted.key);
    const fresh =
      loaded !== undefined &&
      (wanted.request.end <= loaded.fetchedAt || this.now - loaded.fetchedAt < REFRESH_MS);
    const hass = this.#hass;
    if (fresh || this.#pending.has(wanted.key) || hass === undefined) {
      return;
    }
    this.#pending.add(wanted.key);
    void fetchHistory(hass.connection, wanted.request).then((result) => {
      this.#pending.delete(wanted.key);
      this.#loaded.delete(wanted.key);
      this.#loaded.set(wanted.key, { result, fetchedAt: Date.now() });
      while (this.#loaded.size > CACHE_SIZE) {
        const oldest = this.#loaded.keys().next().value;
        if (oldest !== undefined) {
          this.#loaded.delete(oldest);
        }
      }
      this.requestUpdate();
    });
  }

  #currentRoom(rooms: readonly RoomInfo[]): RoomInfo | undefined {
    return rooms.find((r) => r.key === this.room) ?? rooms[0];
  }

  protected override render(): TemplateResult | typeof nothing {
    const hass = this.#hass;
    const config = this.config;
    if (hass === undefined || config === undefined) {
      return nothing;
    }
    const strings = stringsFor(hass.locale.language);
    const state = this.#store?.state ?? { status: "loading" as const };
    const head = html`<div class="card-head">
      <h2>${config.title ?? strings.overview.title}</h2>
      <div class="seg" role="tablist" aria-label=${strings.overview.tabs_label}>
        ${(["house", "rooms"] as const).map(
          (tab) =>
            html`<button
              role="tab"
              aria-selected=${this.tab === tab ? "true" : "false"}
              @click=${() => {
                this.tab = tab;
              }}
            >
              ${tab === "house" ? strings.overview.tab_house : strings.overview.tab_rooms}
            </button>`,
        )}
      </div>
    </div>`;
    if (state.status === "loading") {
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
    const wanted = this.#wanted();
    const loaded =
      wanted === null
        ? undefined
        : (this.#loaded.get(wanted.key) ?? this.#latest(wanted.key.split("|")[0] ?? ""));
    return this.#frame(
      html`${head} ${versionNotice(state.info, strings)}
      ${this.tab === "house" ? this.#house(context, loaded) : this.#rooms(context, loaded)}`,
    );
  }

  /** While a new range loads, keep showing the last result of the same view. */
  #latest(view: string): Loaded | undefined {
    return [...this.#loaded.entries()].reverse().find(([key]) => key.startsWith(`${view}|`))?.[1];
  }

  #frame(content: TemplateResult): TemplateResult {
    return html`<ha-card
      ><div class="wrap"><div class="card-in">${content}</div></div></ha-card
    >`;
  }

  #historyNotice(strings: Strings, loaded: Loaded | undefined): TemplateResult | null {
    if (loaded === undefined) {
      return html`<div class="notice">${strings.overview.loading}</div>`;
    }
    if (!loaded.result.ok) {
      const text =
        loaded.result.error === "recorder_unavailable"
          ? strings.overview.recorder_unavailable
          : strings.overview.history_failed;
      return html`<div class="notice error">${text}</div>`;
    }
    return null;
  }

  #house(c: Context, loaded: Loaded | undefined): TemplateResult {
    const s = c.strings.overview;
    const date = addDays(localDateOf(this.now, c.tz), this.dayOffset);
    const [start, end] = dayBounds(date, c.tz);
    const notice = this.#historyNotice(c.strings, loaded);
    const history = loaded?.result.ok === true ? loaded.result.history : null;
    const usable = history !== null && history.start === start;
    const shown =
      this.mode === "lines" ? c.rooms.filter((r) => !this.hiddenRooms.has(r.key)) : c.rooms;
    const rows: HouseRow[] = usable
      ? shown.map((room) => {
          const data = history.rooms[room.key];
          const heating = clipIntervals(data?.heating ?? [], start, end);
          return {
            key: room.key,
            name: room.name,
            color: roomColor(room.color, c.info.rooms.indexOf(room)),
            segments: houseSegments(
              data?.setpoint ?? [],
              data?.plan ?? [],
              start,
              end,
              Math.min(this.now, end),
            ),
            heating,
            heatedMinutes: heatingMinutes(heating, start, end),
          };
        })
      : [];
    const longDay = c.strings.days.long[weekdayIndex(date)] ?? "";
    const dateText = `${String(date.day)}.${String(date.month).padStart(2, "0")}`;
    const note =
      this.dayOffset === 1
        ? fill(s.note_tomorrow, { day: longDay, date: dateText })
        : this.dayOffset === 0
          ? s.note_today
          : fill(s.note_past, { day: longDay, date: dateText });

    return html`
      <div class="tiles">${c.rooms.map((room) => this.#tile(c, room))}</div>
      <div class="card-head">
        <div class="seg days" role="tablist" aria-label=${s.day_label}>
          ${DAY_OFFSETS.map((offset) => {
            const day = addDays(localDateOf(this.now, c.tz), offset);
            const label =
              offset === 0
                ? s.today
                : offset === 1
                  ? s.tomorrow
                  : (c.strings.days.short[weekdayIndex(day)] ?? "");
            return html`<button
              role="tab"
              aria-selected=${offset === this.dayOffset ? "true" : "false"}
              title="${c.strings.days.long[weekdayIndex(day)] ?? ""} ${String(day.day)}.${String(day.month).padStart(2, "0")}"
              @click=${() => {
                this.dayOffset = offset;
              }}
            >
              ${label}
            </button>`;
          })}
        </div>
        <div class="seg" aria-label=${s.chart_kind}>
          ${(["lines", "heatmap"] as const).map(
            (mode) =>
              html`<button
                aria-pressed=${this.mode === mode ? "true" : "false"}
                @click=${() => {
                  this.mode = mode;
                }}
              >
                ${mode === "lines" ? s.lines : s.heatmap}
              </button>`,
          )}
        </div>
      </div>
      ${
        this.mode === "lines"
          ? html`<div class="chips">
              ${c.rooms.map(
                (room) =>
                  html`<button
                    class="chip"
                    aria-pressed=${this.hiddenRooms.has(room.key) ? "false" : "true"}
                    style=${styleMap({ "--rc": roomColor(room.color, c.info.rooms.indexOf(room)) })}
                    @click=${() => {
                      this.#toggle(room.key);
                    }}
                  >
                    <i class="dot"></i>${room.name}
                  </button>`,
              )}
            </div>`
          : nothing
      }
      ${
        notice ??
        html`<termoplan-house-chart
          .rows=${rows}
          .strings=${c.strings}
          .tz=${c.tz}
          .start=${start}
          .end=${end}
          .now=${this.now}
          .mode=${this.mode}
          .locale=${c.locale}
          .hour12=${c.hour12}
          @tp-room=${(e: CustomEvent<{ key: string }>) => {
            this.#openRoom(e.detail.key);
          }}
        ></termoplan-house-chart>`
      }
      ${
        this.mode === "heatmap"
          ? html`<div class="legend">
              <span>15°</span
              ><span
                class="grad"
                style=${styleMap({
                  background: `linear-gradient(90deg, ${temperatureColor(150)}, ${temperatureColor(193)}, ${temperatureColor(235)})`,
                })}
              ></span
              ><span>23,5°+</span>
            </div>`
          : nothing
      }
      <div class="legend">
        <span class="note">${note}</span>
        <span><i class="lg-heat"></i>${s.legend_heating}</span>
        <span><i class="lg-man"></i>${s.legend_manual}</span>
      </div>
      <p class="hint">
        <span class="fine">${s.hint_fine}</span><span class="touch">${s.hint_touch}</span>
      </p>
    `;
  }

  #tile(c: Context, room: RoomInfo): TemplateResult {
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
      style=${styleMap({ "--rc": roomColor(room.color, c.info.rooms.indexOf(room)) })}
      aria-label=${fill(s.open_room, { room: room.name })}
      @click=${() => {
        this.#openRoom(room.key);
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

  #rooms(c: Context, loaded: Loaded | undefined): TemplateResult {
    const s = c.strings.overview;
    const room = this.#currentRoom(c.rooms) ?? c.rooms[0];
    if (room === undefined) {
      return html``;
    }
    const color = roomColor(room.color, c.info.rooms.indexOf(room));
    const notice = this.#historyNotice(c.strings, loaded);
    const history = loaded?.result.ok === true ? loaded.result.history : null;
    const data = history?.rooms[room.key];
    return html`
      <div class="roomlist" role="radiogroup" aria-label=${s.rooms_label}>
        ${c.rooms.map((r) => {
          const measured = measuredTenths(c.hass, r);
          return html`<button
            class="rbtn"
            role="radio"
            aria-checked=${r.key === room.key ? "true" : "false"}
            style=${styleMap({ "--rc": roomColor(r.color, c.info.rooms.indexOf(r)) })}
            @click=${() => {
              this.room = r.key;
            }}
          >
            <i class="dot"></i
            >${r.name}${measured === null ? nothing : html`<span class="tv">${formatTenths(measured, c.locale)}</span>`}
          </button>`;
        })}
      </div>
      <div class="card-head">
        <div class="dayline">
          <h3>${room.name}</h3>
          <span class="sub">${s.rooms_hint}</span>
        </div>
        <div class="seg" aria-label=${s.range_label}>
          ${RANGES.map(
            (range) =>
              html`<button
                aria-pressed=${this.range === range ? "true" : "false"}
                @click=${() => {
                  this.range = range;
                }}
              >
                ${s.ranges[range]}
              </button>`,
          )}
        </div>
      </div>
      ${
        notice ??
        (history === null || data === undefined
          ? nothing
          : this.#roomDetails(
              c,
              room,
              color,
              history.start,
              history.end,
              data,
              history.outdoor,
              history.now,
            ))
      }
    `;
  }

  #roomDetails(
    c: Context,
    room: RoomInfo,
    color: string,
    start: number,
    end: number,
    data: RoomHistory,
    outdoor: readonly (readonly [number, number | null])[] | null,
    dataEnd: number,
  ): TemplateResult {
    const s = c.strings.overview;
    const minutes = Math.round(heatingMinutes(data.heating, start, end));
    const deviation = meanDeviation(data.measured, data.setpoint, start, end);
    const manual = data.events.filter((e) => e.type === "manual_change");
    const overrides = manual.filter((e) => {
      const value = e.data["new"];
      return typeof value === "number" && value !== planAt(data.plan, e.at);
    });
    const markers: Marker[] = manual.flatMap((e) => {
      const value = e.data["new"];
      return typeof value === "number"
        ? [{ at: e.at, label: fill(s.marker_manual, { value: formatTenths(value, c.locale) }) }]
        : [];
    });
    const deviationText =
      deviation === null
        ? "—"
        : `± ${new Intl.NumberFormat(c.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(deviation / 10)}°`;
    const stats: [string, string][] = [
      [
        s.stat_heating,
        fill(s.duration, {
          hours: Math.floor(minutes / 60),
          minutes: String(minutes % 60).padStart(2, "0"),
        }),
      ],
      [s.stat_starts, String(heatingStarts(data.heating, start, end))],
      [s.stat_deviation, deviationText],
      [s.stat_overrides, String(overrides.length)],
    ];
    return html`
      <div class="stats">
        ${stats.map(([k, v]) => html`<div class="stat"><span class="k">${k}</span><span class="v">${v}</span></div>`)}
      </div>
      <div class="legend">
        <span
          ><i class="lg-line" style=${styleMap({ "--rc": color })}></i>${s.legend_measured}</span
        >
        <span><i class="lg-sp"></i>${s.legend_setpoint}</span>
        <span><i class="lg-plan"></i>${s.legend_plan}</span>
        <span><i class="lg-heat"></i>${s.legend_heating}</span>
      </div>
      <termoplan-room-chart
        .strings=${c.strings}
        .tz=${c.tz}
        .measured=${data.measured}
        .setpoint=${data.setpoint}
        .plan=${data.plan}
        .heating=${data.heating}
        .markers=${markers}
        .outdoor=${outdoor}
        .start=${start}
        .end=${end}
        .dataEnd=${dataEnd}
        .tickHours=${RANGE_SPANS[this.range].tickHours}
        .color=${color}
        .label=${fill(s.room_chart_label, { room: room.name })}
        .locale=${c.locale}
        .hour12=${c.hour12}
      ></termoplan-room-chart>
      <div class="box">
        <h3>${s.events_title}</h3>
        <ul class="events">
          ${
            data.events.length === 0
              ? html`<li class="empty">${s.no_events}</li>`
              : [...data.events]
                  .reverse()
                  .slice(0, EVENTS_SHOWN)
                  .map(
                    (e) =>
                      html`<li>
                        <span class="when">${this.#when(c, e.at)}</span
                        ><span>${eventText(c, e)}</span>
                      </li>`,
                  )
          }
        </ul>
      </div>
    `;
  }

  #when(c: Context, at: number): string {
    const date = localDateOf(at, c.tz);
    return `${dateLabel(date, c.strings)}, ${formatMinute(nowIn(c.tz, at).minute, c.locale, c.hour12)}`;
  }

  #toggle(key: string): void {
    const hidden = new Set(this.hiddenRooms);
    if (hidden.has(key)) {
      hidden.delete(key);
    } else {
      hidden.add(key);
    }
    this.hiddenRooms = hidden;
  }

  #openRoom(key: string): void {
    this.room = key;
    this.tab = "rooms";
  }

  static override styles = [
    tokens,
    controls,
    roomControls,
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
        flex-wrap: wrap;
        gap: 10px 14px;
        align-items: center;
        justify-content: space-between;
      }
      h2 {
        font-weight: 500;
        font-size: 18px;
        margin: 0;
      }
      .seg {
        display: inline-flex;
        flex-wrap: wrap;
        gap: 2px;
        background: var(--tp-surface-2);
        border-radius: 10px;
        padding: 3px;
      }
      .seg button {
        border: 0;
        background: transparent;
        padding: 6px 11px;
        border-radius: 8px;
        cursor: pointer;
        color: var(--tp-muted);
        font-weight: 500;
        white-space: nowrap;
        font-size: 13px;
      }
      .seg button[aria-selected="true"],
      .seg button[aria-pressed="true"] {
        background: var(--tp-surface);
        color: var(--tp-ink);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
      }
      .seg.days button {
        padding: 5px 9px;
      }
      .chip[aria-pressed="false"] {
        opacity: 0.45;
      }
      .chip .dot {
        width: 8px;
        height: 8px;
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
      .tile:hover {
        border-color: var(--rc);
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
        gap: 7px;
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
      .dayline {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 4px 10px;
      }
      .dayline h3 {
        font-size: 16px;
      }
      .stats {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .stat {
        background: var(--tp-surface-2);
        border-radius: 10px;
        padding: 8px 10px;
        display: grid;
        gap: 2px;
      }
      .stat .k {
        font-size: 11.5px;
        color: var(--tp-muted);
      }
      .stat .v {
        font-size: 17px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 14px;
        font-size: 12px;
        color: var(--tp-muted);
        align-items: center;
      }
      .legend .note {
        color: var(--tp-ink);
      }
      .legend i {
        display: inline-block;
        vertical-align: middle;
        margin-right: 6px;
      }
      .lg-line {
        width: 20px;
        height: 0;
        border-top: 2.5px solid var(--rc);
      }
      .lg-sp {
        width: 20px;
        height: 0;
        border-top: 1.5px solid var(--tp-ink);
      }
      .lg-plan {
        width: 20px;
        height: 0;
        border-top: 1.5px dashed var(--tp-muted);
      }
      .lg-heat {
        width: 14px;
        height: 10px;
        background: var(--tp-heat);
        border-radius: 2px;
      }
      .lg-man {
        width: 20px;
        height: 10px;
        border: 1.5px dashed var(--tp-ink);
        border-radius: 3px;
      }
      .grad {
        height: 10px;
        border-radius: 5px;
        width: 140px;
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
      .events {
        display: grid;
        gap: 6px;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .events li {
        display: flex;
        flex-wrap: wrap;
        gap: 2px 10px;
        align-items: baseline;
        font-size: 13px;
      }
      .events .when {
        color: var(--tp-muted);
        flex: none;
        min-width: 9.5em;
        font-variant-numeric: tabular-nums;
      }
      .events .empty {
        color: var(--tp-muted);
      }
      @container (min-width: 520px) {
        .tiles {
          grid-template-columns: repeat(3, minmax(0, 1fr));
        }
      }
      @container (min-width: 560px) {
        .stats {
          grid-template-columns: repeat(4, minmax(0, 1fr));
        }
      }
      @container (max-width: 439px) {
        .card-in {
          padding: 12px;
        }
      }
      @media (pointer: coarse) {
        .hint .touch {
          display: inline;
        }
        .hint .fine {
          display: none;
        }
        .seg button {
          padding: 8px 12px;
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

function weekdayIndex(date: { year: number; month: number; day: number }): number {
  return (new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() + 6) % 7;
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

if (!customElements.get(OVERVIEW_TYPE)) {
  customElements.define(OVERVIEW_TYPE, OverviewCard);
}

declare global {
  interface HTMLElementTagNameMap {
    "termoplan-overview-card": OverviewCard;
  }
}
