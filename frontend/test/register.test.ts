import { describe, expect, it } from "vitest";

import { type CustomCardEntry, registerCards } from "../src/register";

describe("card picker entries", () => {
  it("follow the language at the time the picker reads them, with a preview", () => {
    const entries: CustomCardEntry[] = [];
    let language = "en";
    registerCards(entries, () => language);

    expect(entries.map((e) => [e.type, e.name, e.preview])).toEqual([
      ["termoplan-schedule-card", "Termoplan: heating schedule", true],
      ["termoplan-overview-card", "Termoplan: heating overview", true],
    ]);
    language = "pl";
    expect(entries.map((e) => e.name)).toEqual([
      "Termoplan: harmonogram ogrzewania",
      "Termoplan: przegląd ogrzewania",
    ]);
    expect(entries[1]?.description).toContain("Wszystkie pomieszczenia");
  });

  it("are added once even if the bundle loads twice", () => {
    const entries: CustomCardEntry[] = [];
    registerCards(entries, () => "en");
    registerCards(entries, () => "en");

    expect(entries).toHaveLength(2);
  });
});
