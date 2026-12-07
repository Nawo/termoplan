/** Formatting and parsing of temperatures and times for display and form inputs. */

import { MINUTES_PER_DAY } from "./schedule";
import { fromTenths } from "./temps";

const numberFormats = new Map<string, Intl.NumberFormat>();
const timeFormats = new Map<string, Intl.DateTimeFormat>();

/** "21,5°" in Polish, "21.5°" in English. */
export function formatTenths(tenths: number, locale: string): string {
  let format = numberFormats.get(locale);
  if (format === undefined) {
    format = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    numberFormats.set(locale, format);
  }
  return `${format.format(fromTenths(tenths))}°`;
}

/** A temperature for an input field, without the degree sign: "21,5". */
export function formatNumber(tenths: number, locale: string): string {
  return formatTenths(tenths, locale).slice(0, -1);
}

/** A temperature step without needless decimals: "0,5°", "1°". */
export function formatStep(tenths: number, locale: string): string {
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(fromTenths(tenths))}°`;
}

/** A minute of the day as a clock time: "06:00", or "6:00 AM" with a 12-hour clock. */
export function formatMinute(minute: number, locale: string, hour12: boolean): string {
  if (!hour12) {
    const wrapped = ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`;
  }
  const key = `${locale}|12`;
  let format = timeFormats.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "UTC",
    });
    timeFormats.set(key, format);
  }
  return format.format(Date.UTC(1970, 0, 1, 0, minute));
}

/** The minute of a `<input type="time">` value ("HH:MM"), or null when it is not one. */
export function parseTimeInput(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (match === null) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

/** The `<input type="time">` value for a minute. */
export function timeInputValue(minute: number): string {
  return formatMinute(minute, "en", false);
}

/** A typed number, accepting a decimal comma; null when it is not a finite number. */
export function parseDecimal(value: string): number | null {
  const text = value.trim().replace(",", ".");
  if (text === "") {
    return null;
  }
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
