/** Week schedules: parsing, serialisation and the value within a day (spec/schedule.md). */

export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const MINUTES_PER_DAY = 1440;
export const MAX_POINTS_PER_DAY = 48;
export const MIN_TENTHS = 40;
export const MAX_TENTHS = 350;

export type DayKey = (typeof DAY_KEYS)[number];
/** 0 = Monday … 6 = Sunday, the index into `Week`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** From `minute` after local midnight the setpoint is `tenths`. */
export interface Point {
  readonly minute: number;
  readonly tenths: number;
}

/** At least one point, the first at minute 0, minutes strictly increasing. */
export type Day = readonly [Point, ...Point[]];
/** A validated week; index 0 is Monday. */
export type Week = readonly [Day, Day, Day, Day, Day, Day, Day];

export type WeekJson = Record<DayKey, { minute: number; tenths: number }[]>;

/** Why a week document was rejected. The values are part of the WebSocket API. */
export type ScheduleErrorCode =
  | "not_object"
  | "missing_day"
  | "unknown_key"
  | "day_not_list"
  | "empty_day"
  | "too_many_points"
  | "point_not_object"
  | "bad_point_keys"
  | "minute_not_integer"
  | "minute_out_of_range"
  | "tenths_not_integer"
  | "tenths_out_of_range"
  | "first_not_midnight"
  | "not_increasing";

/** `path` is a JSON Pointer (RFC 6901) to the offending value. */
export interface ScheduleError {
  readonly code: ScheduleErrorCode;
  readonly path: string;
}

export type ParseResult =
  | { readonly ok: true; readonly week: Week }
  | { readonly ok: false; readonly error: ScheduleError };

class Invalid extends Error {
  constructor(
    readonly code: ScheduleErrorCode,
    readonly path: string,
  ) {
    super(`${code} at ${path || "/"}`);
  }
}

/** Validate a decoded JSON week and return it in normalised form. */
export function parseWeek(data: unknown): ParseResult {
  try {
    return { ok: true, week: parseOrThrow(data) };
  } catch (err) {
    if (err instanceof Invalid) {
      return { ok: false, error: { code: err.code, path: err.path } };
    }
    throw err;
  }
}

/** Serialise a week to its JSON form; `parseWeek` reverses it exactly. */
export function dumpWeek(week: Week): WeekJson {
  const dump = (weekday: Weekday) =>
    week[weekday].map((p) => ({ minute: p.minute, tenths: p.tenths }));
  return {
    mon: dump(0),
    tue: dump(1),
    wed: dump(2),
    thu: dump(3),
    fri: dump(4),
    sat: dump(5),
    sun: dump(6),
  };
}

/** The setpoint in force at `minute` of the day. Throws `RangeError` outside 0–1439. */
export function valueAt(day: Day, minute: number): number {
  if (!Number.isInteger(minute) || minute < 0 || minute >= MINUTES_PER_DAY) {
    throw new RangeError(`minute must be an integer in 0..${String(MINUTES_PER_DAY - 1)}`);
  }
  let value = day[0].tenths;
  for (const point of day) {
    if (point.minute > minute) {
      break;
    }
    value = point.tenths;
  }
  return value;
}

function parseOrThrow(data: unknown): Week {
  if (!isRecord(data)) {
    throw new Invalid("not_object", "");
  }
  for (const key of DAY_KEYS) {
    if (!Object.hasOwn(data, key)) {
      throw new Invalid("missing_day", pointer(key));
    }
  }
  for (const key of Object.keys(data)) {
    if (!(DAY_KEYS as readonly string[]).includes(key)) {
      throw new Invalid("unknown_key", pointer(key));
    }
  }
  const day = (key: DayKey) => parseDay(data[key], key);
  return [day("mon"), day("tue"), day("wed"), day("thu"), day("fri"), day("sat"), day("sun")];
}

function parseDay(raw: unknown, key: DayKey): Day {
  const path = pointer(key);
  if (!Array.isArray(raw)) {
    throw new Invalid("day_not_list", path);
  }
  if (raw.length > MAX_POINTS_PER_DAY) {
    throw new Invalid("too_many_points", path);
  }
  const points: Point[] = [];
  raw.forEach((item: unknown, index) => {
    const point = parsePoint(item, `${path}/${String(index)}`);
    const previous = points.at(-1);
    if (previous === undefined && point.minute !== 0) {
      throw new Invalid("first_not_midnight", `${path}/${String(index)}/minute`);
    }
    if (previous !== undefined && point.minute <= previous.minute) {
      throw new Invalid("not_increasing", `${path}/${String(index)}/minute`);
    }
    points.push(point);
  });
  const [first, ...rest] = points;
  if (first === undefined) {
    throw new Invalid("empty_day", path);
  }
  return [first, ...rest];
}

function parsePoint(item: unknown, path: string): Point {
  if (!isRecord(item)) {
    throw new Invalid("point_not_object", path);
  }
  const keys = Object.keys(item);
  if (keys.length !== 2 || !Object.hasOwn(item, "minute") || !Object.hasOwn(item, "tenths")) {
    throw new Invalid("bad_point_keys", path);
  }
  const minute = item["minute"];
  if (!isInteger(minute)) {
    throw new Invalid("minute_not_integer", `${path}/minute`);
  }
  if (minute < 0 || minute >= MINUTES_PER_DAY) {
    throw new Invalid("minute_out_of_range", `${path}/minute`);
  }
  const tenths = item["tenths"];
  if (!isInteger(tenths)) {
    throw new Invalid("tenths_not_integer", `${path}/tenths`);
  }
  if (tenths < MIN_TENTHS || tenths > MAX_TENTHS) {
    throw new Invalid("tenths_out_of_range", `${path}/tenths`);
  }
  return { minute, tenths };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function pointer(key: string): string {
  return "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
}
