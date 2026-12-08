/** Helpers shared by the cards: which rooms to show and what their devices report now. */

import { html, nothing, type TemplateResult } from "lit";

import { formatMinute } from "../core/format";
import type { Weekday } from "../core/schedule";
import { toTenths } from "../core/temps";
import { addDays, localDateOf, weekdayOf, type Zone } from "../core/zoned";
import type { Info, RoomInfo } from "../data/api";
import type { HomeAssistant } from "../data/hass";
import { fill, type Strings } from "../i18n";
import { API_VERSION, CARDS_VERSION } from "../version";

/** The weekday and minute of the day at an instant, in the server's time zone. */
export interface Now {
  readonly day: Weekday;
  readonly minute: number;
}

/**
 * Tells the user when the cards and the integration do not match: an incompatible API needs a
 * restart of Home Assistant; another version usually means the page still runs the cards from
 * before an update.
 */
export function versionNotice(info: Info, strings: Strings): TemplateResult | typeof nothing {
  if (info.api_version !== API_VERSION) {
    return html`<div class="notice error" role="alert">${strings.errors.api_mismatch}</div>`;
  }
  if (info.version !== CARDS_VERSION) {
    return html`<div class="notice warn" role="status">
      ${fill(strings.errors.version_mismatch, { integration: info.version, cards: CARDS_VERSION })}
    </div>`;
  }
  return nothing;
}

/** Rooms the card shows, in the card's order when it lists them. */
export function visibleRooms(info: Info, keys: readonly string[] | undefined): RoomInfo[] {
  if (keys === undefined) {
    return info.rooms;
  }
  return keys.flatMap((key) => info.rooms.filter((room) => room.key === key));
}

export function nowIn(tz: Zone, at: number): Now {
  const date = localDateOf(at, tz);
  const wall = tz.wallMs(at);
  return {
    day: weekdayOf(date),
    minute: Math.floor((wall - Date.UTC(date.year, date.month - 1, date.day)) / 60_000),
  };
}

/** "at 06:00", "tomorrow at 06:00" or "on Monday at 06:00", in the server's time zone. */
export function whenLabel(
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

export function currentSetpoint(hass: HomeAssistant, room: RoomInfo): number | null {
  const first = room.climate[0];
  const value = first === undefined ? undefined : hass.states[first]?.attributes["temperature"];
  return typeof value === "number" && Number.isFinite(value) ? toTenths(value) : null;
}
