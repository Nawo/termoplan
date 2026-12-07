/** Misuse of the core API fails loudly instead of computing something plausible. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseWeek, type Week } from "../../src/core/schedule";
import { nextTransition, plannedValue, planSegments } from "../../src/core/timeline";
import { localDateOf, localToUtc, zone } from "../../src/core/zoned";

const TZ = zone("Europe/Warsaw");
const WEEK: Week = [
  [{ minute: 0, tenths: 200 }],
  [{ minute: 0, tenths: 200 }],
  [{ minute: 0, tenths: 200 }],
  [{ minute: 0, tenths: 200 }],
  [{ minute: 0, tenths: 200 }],
  [{ minute: 0, tenths: 200 }],
  [{ minute: 0, tenths: 200 }],
];
const AT = Date.UTC(2027, 0, 4, 12);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("instants", () => {
  it.each([
    ["localDateOf", () => localDateOf(Number.NaN, TZ)],
    ["plannedValue", () => plannedValue(WEEK, Number.NaN, TZ)],
    ["nextTransition", () => nextTransition(WEEK, Number.POSITIVE_INFINITY, TZ)],
    ["planSegments start", () => planSegments(WEEK, Number.NaN, AT, TZ)],
    ["planSegments end", () => planSegments(WEEK, AT, Number.NaN, TZ)],
  ])("%s rejects non-finite instants", (_name, call) => {
    expect(call).toThrow(RangeError);
  });
});

describe("zones", () => {
  it("rejects unknown zone names", () => {
    expect(() => zone("Mars/Olympus_Mons")).toThrow(RangeError);
  });

  it("returns the same zone object for the same name", () => {
    expect(zone("Europe/Warsaw")).toBe(TZ);
  });

  it("fails loudly if Intl returns incomplete parts", () => {
    const tz = zone("Asia/Tokyo");
    vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts").mockReturnValue([
      { type: "year", value: "2027" },
    ]);
    expect(() => tz.wallMs(AT)).toThrow("incomplete");
  });

  it.each([-1, 1440, 1.5])("localToUtc rejects minute %d", (minute) => {
    expect(() => localToUtc({ year: 2027, month: 1, day: 4 }, minute, TZ)).toThrow(RangeError);
  });

  it("keeps milliseconds of instants before 1970", () => {
    const at = Date.UTC(1969, 11, 31, 23, 59, 59, 250);
    expect(zone("UTC").wallMs(at)).toBe(at);
  });
});

describe("parseWeek", () => {
  it("does not swallow unexpected exceptions", () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new TypeError("boom");
        },
        has() {
          return true;
        },
        getOwnPropertyDescriptor() {
          return { configurable: true, enumerable: true, value: [] };
        },
      },
    );
    expect(() => parseWeek(hostile)).toThrow("boom");
  });
});
