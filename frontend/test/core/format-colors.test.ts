import { describe, expect, it } from "vitest";

import { roomColor, temperatureColor } from "../../src/core/colors";
import {
  formatMinute,
  formatNumber,
  formatStep,
  formatTenths,
  parseDecimal,
  parseTimeInput,
  timeInputValue,
} from "../../src/core/format";

describe("format", () => {
  it("formats temperatures per locale", () => {
    expect(formatTenths(215, "pl")).toBe("21,5°");
    expect(formatTenths(200, "en")).toBe("20.0°");
    expect(formatTenths(215, "pl")).toBe("21,5°");
  });

  it("formats times with a 24- or 12-hour clock", () => {
    expect(formatMinute(365, "pl", false)).toBe("06:05");
    expect(formatMinute(1440, "pl", false)).toBe("00:00");
    expect(formatMinute(-60, "pl", false)).toBe("23:00");
    expect(formatMinute(390, "en-US", true)).toBe("6:30 AM");
    expect(formatMinute(780, "en-US", true)).toBe("1:00 PM");
    expect(timeInputValue(75)).toBe("01:15");
  });

  it("formats numbers for input fields", () => {
    expect(formatNumber(215, "pl")).toBe("21,5");
    expect(formatNumber(200, "en")).toBe("20.0");
  });

  it("formats steps without needless decimals", () => {
    expect(formatStep(5, "pl")).toBe("0,5°");
    expect(formatStep(10, "en")).toBe("1°");
  });

  it("parses time inputs", () => {
    expect(parseTimeInput("07:45")).toBe(465);
    expect(parseTimeInput("24:00")).toBeNull();
    expect(parseTimeInput("12:60")).toBeNull();
    expect(parseTimeInput("7:45")).toBeNull();
  });

  it("parses decimals with a comma or a dot", () => {
    expect(parseDecimal(" 21,5 ")).toBe(21.5);
    expect(parseDecimal("19.0")).toBe(19);
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("abc")).toBeNull();
    expect(parseDecimal("1e999")).toBeNull();
  });
});

describe("colors", () => {
  it("uses configured, named or automatic room colours", () => {
    expect(roomColor("#12abEF", 0)).toBe("#12abEF");
    expect(roomColor("teal", 0)).toBe("var(--teal-color)");
    expect(roomColor(null, 0)).toBe("var(--blue-color)");
    expect(roomColor(null, 11)).toBe("var(--purple-color)");
    expect(roomColor("url(x)", 2)).toBe("var(--teal-color)");
  });

  it("blends temperatures from cold to warm", () => {
    expect(temperatureColor(100)).toBe("color-mix(in oklab, var(--tp-mid) 0%, var(--tp-cold))");
    expect(temperatureColor(150 + 85 / 4)).toBe(
      "color-mix(in oklab, var(--tp-mid) 50%, var(--tp-cold))",
    );
    expect(temperatureColor(235)).toBe("color-mix(in oklab, var(--tp-warm) 100%, var(--tp-mid))");
  });
});
