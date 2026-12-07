import { describe, expect, it } from "vitest";

import { dumpWeek, parseWeek, valueAt, type ScheduleError } from "../../src/core/schedule";
import { fromTenths, toTenths } from "../../src/core/temps";
import { nextTransition, plannedValue, planSegments } from "../../src/core/timeline";
import { localToUtc, zone } from "../../src/core/zoned";
import { instant, loadSpec, localDate, validWeek } from "./vectors";

interface Case<I, E> {
  id: string;
  input: I;
  expect: E;
}

interface TempsFile {
  to_tenths: Case<number, number>[];
  to_tenths_errors: { id: string; input: string }[];
  from_tenths: Case<number, number>[];
}

interface ScheduleFile {
  valid: { id: string; input: unknown }[];
  invalid: Case<unknown, ScheduleError>[];
  value_at: {
    day: unknown;
    cases: { id: string; minute: number; expect: number }[];
    errors: { id: string; minute: number }[];
  };
}

interface TimelineFile {
  weeks: Record<string, unknown>;
  local_to_utc: { id: string; tz: string; date: string; minute: number; expect: string }[];
  planned_value: { id: string; week: string; tz: string; at: string; expect: number }[];
  next_transition: {
    id: string;
    week: string;
    tz: string;
    at: string;
    expect: { at: string; tenths: number } | null;
  }[];
  plan_segments: {
    id: string;
    week: string;
    tz: string;
    start: string;
    end: string;
    expect: { start: string; end: string; tenths: number }[];
  }[];
}

const temps = loadSpec("vectors/temps.json") as TempsFile;
const schedule = loadSpec("vectors/schedule.json") as ScheduleFile;
const timeline = loadSpec("vectors/timeline.json") as TimelineFile;

const week = (name: string) => validWeek(timeline.weeks[name]);

describe("temps.json", () => {
  it.each(temps.to_tenths)("toTenths $id", ({ input, expect: expected }) => {
    expect(toTenths(input)).toBe(expected);
  });

  it.each(temps.to_tenths_errors)("toTenths rejects $id", ({ input }) => {
    expect(() => toTenths(Number(input))).toThrow(RangeError);
  });

  it.each(temps.from_tenths)("fromTenths $id", ({ input, expect: expected }) => {
    expect(fromTenths(input)).toBe(expected);
  });
});

describe("schedule.json", () => {
  it.each(schedule.valid)("parses and round-trips $id", ({ input }) => {
    expect(dumpWeek(validWeek(input))).toEqual(input);
  });

  it.each(schedule.invalid)("rejects $id", ({ input, expect: expected }) => {
    expect(parseWeek(input)).toEqual({ ok: false, error: expected });
  });

  const day = validWeek(
    Object.fromEntries(weekdayKeys().map((k) => [k, schedule.value_at.day])),
  )[0];

  it.each(schedule.value_at.cases)("valueAt $id", ({ minute, expect: expected }) => {
    expect(valueAt(day, minute)).toBe(expected);
  });

  it.each(schedule.value_at.errors)("valueAt rejects $id", ({ minute }) => {
    expect(() => valueAt(day, minute)).toThrow(RangeError);
  });
});

describe("timeline.json", () => {
  it.each(timeline.local_to_utc)("localToUtc $id", (c) => {
    expect(localToUtc(localDate(c.date), c.minute, zone(c.tz))).toBe(instant(c.expect));
  });

  it.each(timeline.planned_value)("plannedValue $id", (c) => {
    expect(plannedValue(week(c.week), instant(c.at), zone(c.tz))).toBe(c.expect);
  });

  it.each(timeline.next_transition)("nextTransition $id", (c) => {
    const expected = c.expect && { at: instant(c.expect.at), tenths: c.expect.tenths };
    expect(nextTransition(week(c.week), instant(c.at), zone(c.tz))).toEqual(expected);
  });

  it.each(timeline.plan_segments)("planSegments $id", (c) => {
    const result = planSegments(week(c.week), instant(c.start), instant(c.end), zone(c.tz));
    expect(result).toEqual(
      c.expect.map((s) => ({ start: instant(s.start), end: instant(s.end), tenths: s.tenths })),
    );
  });
});

function weekdayKeys(): string[] {
  return ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
}
