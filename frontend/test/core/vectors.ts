import { readFileSync } from "node:fs";

import { parseWeek, type Week } from "../../src/core/schedule";

const SPEC = new URL("../../../spec/", import.meta.url);

/** Read a JSON file from `spec/`; the caller asserts the shape it expects. */
export function loadSpec(path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, SPEC), "utf8"));
}

/** Parse a week that a vector file declares valid. */
export function validWeek(data: unknown): Week {
  const result = parseWeek(data);
  if (!result.ok) {
    throw new Error(`vector week is invalid: ${result.error.code} at ${result.error.path}`);
  }
  return result.week;
}

/** Parse an ISO 8601 instant from a vector. */
export function instant(text: string): number {
  const at = Date.parse(text);
  if (Number.isNaN(at)) {
    throw new Error(`bad instant in vector: ${text}`);
  }
  return at;
}

/** Turn `"2027-03-28"` into a local date. */
export function localDate(text: string): { year: number; month: number; day: number } {
  const [year, month, day] = text.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    throw new Error(`bad date in vector: ${text}`);
  }
  return { year, month, day };
}
