import { describe, expect, it } from "vitest";

import { en } from "../src/i18n/en";
import { fill, fillParts, stringsFor } from "../src/i18n";
import { pl } from "../src/i18n/pl";

function shape(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.length;
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)]));
  }
  return typeof value;
}

function placeholders(value: unknown, path = ""): string[] {
  if (typeof value === "string") {
    return [...value.matchAll(/\{(\w+)\}/g)].map((m) => `${path}:${m[1] ?? ""}`).sort();
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => placeholders(v, `${path}.${k}`));
  }
  return [];
}

describe("i18n", () => {
  it("Polish has the same keys, list lengths and placeholders as English", () => {
    expect(shape(pl)).toEqual(shape(en));
    expect(placeholders(pl)).toEqual(placeholders(en));
  });

  it("picks a language by its primary subtag, English otherwise", () => {
    expect(stringsFor("pl")).toBe(pl);
    expect(stringsFor("PL-pl")).toBe(pl);
    expect(stringsFor("de")).toBe(en);
    expect(stringsFor("")).toBe(en);
  });

  it("fills placeholders and keeps unknown ones visible", () => {
    expect(fill("{a} and {b}", { a: 1 })).toBe("1 and {b}");
    expect(fillParts("then {value} {when}", { value: 5, when: "now" })).toEqual([
      "then ",
      5,
      " ",
      "now",
      "",
    ]);
    expect(fillParts("{x}", {})).toEqual(["", "{x}", ""]);
  });
});
