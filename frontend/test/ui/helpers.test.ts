/** Helpers of the cards without a DOM: device readings, labels and tooltip placement. */
import { describe, expect, it } from "vitest";

import { currentSetpoint, isHeating, measuredTenths, whenLabel } from "../../src/cards/shared";
import { zone } from "../../src/core/zoned";
import type { RoomInfo } from "../../src/data/api";
import type { HassEntity, HomeAssistant } from "../../src/data/hass";
import { stringsFor } from "../../src/i18n";
import { dateLabel, tickLabel, tooltipLeft } from "../../src/ui/axis";

const pl = stringsFor("pl");
const TZ = zone("Europe/Warsaw");
// Monday 2027-01-04 10:00 in Warsaw.
const NOW = Date.UTC(2027, 0, 4, 9, 0);

function hass(states: Record<string, Partial<HassEntity>>): HomeAssistant {
  return {
    connection: {} as HomeAssistant["connection"],
    language: "pl",
    locale: { language: "pl", time_format: "24" },
    states: Object.fromEntries(
      Object.entries(states).map(([id, s]) => [
        id,
        { entity_id: id, state: "", attributes: {}, ...s },
      ]),
    ),
  };
}

function room(extra: Partial<RoomInfo>): RoomInfo {
  return {
    key: "r",
    name: "R",
    color: null,
    climate: ["climate.a", "climate.b"],
    temperature: null,
    heating: null,
    ...extra,
  };
}

describe("whenLabel", () => {
  it.each([
    [Date.UTC(2027, 0, 4, 20, 0), "o 21:00"],
    [Date.UTC(2027, 0, 5, 5, 0), "jutro o 06:00"],
    [Date.UTC(2027, 0, 7, 5, 0), "w czwartek o 06:00"],
  ])("labels %s relative to today", (at, label) => {
    expect(whenLabel(at, TZ, NOW, pl, "pl", false)).toBe(label);
  });
});

describe("room readings", () => {
  it("reads the room sensor, ignoring empty and non-numeric states", () => {
    const sensor = room({ temperature: "sensor.t" });
    expect(measuredTenths(hass({ "sensor.t": { state: "20.46" } }), sensor)).toBe(205);
    expect(measuredTenths(hass({ "sensor.t": { state: "" } }), sensor)).toBeNull();
    expect(measuredTenths(hass({ "sensor.t": { state: "unavailable" } }), sensor)).toBeNull();
    expect(measuredTenths(hass({}), sensor)).toBeNull();
  });

  it("falls back to the first climate entity that measures", () => {
    const states = hass({
      "climate.a": { attributes: { current_temperature: Number.NaN } },
      "climate.b": { attributes: { current_temperature: 19.5 } },
    });
    expect(measuredTenths(states, room({}))).toBe(195);
    expect(measuredTenths(hass({}), room({}))).toBeNull();
  });

  it("tells heating from a heating entity or the climate entities' actions", () => {
    const switched = room({ heating: "switch.h" });
    expect(isHeating(hass({ "switch.h": { state: "on" } }), switched)).toBe(true);
    expect(isHeating(hass({ "switch.h": { state: "off" } }), switched)).toBe(false);
    expect(isHeating(hass({ "switch.h": { state: "unavailable" } }), switched)).toBeNull();
    const actions = hass({
      "climate.a": { attributes: { hvac_action: "idle" } },
      "climate.b": { attributes: { hvac_action: "heating" } },
    });
    expect(isHeating(actions, room({}))).toBe(true);
    expect(isHeating(hass({}), room({}))).toBeNull();
  });

  it("reads the first climate entity's setpoint", () => {
    expect(
      currentSetpoint(hass({ "climate.a": { attributes: { temperature: 21 } } }), room({})),
    ).toBe(210);
    expect(currentSetpoint(hass({ "climate.a": { attributes: {} } }), room({}))).toBeNull();
    expect(currentSetpoint(hass({}), room({ climate: [] }))).toBeNull();
  });
});

describe("axis", () => {
  it("labels ticks as times, or bare hours when crowded", () => {
    expect(tickLabel(360, "pl", false, false)).toBe("06:00");
    expect(tickLabel(360, "pl", false, true)).toBe("6");
  });

  it("labels dates with the weekday", () => {
    expect(dateLabel({ year: 2027, month: 1, day: 4 }, pl)).toBe("pn 4.01");
  });

  it("places tooltips right of the pointer, or left when they would not fit", () => {
    expect(tooltipLeft(100, 190, 600)).toBe(114);
    expect(tooltipLeft(500, 190, 600)).toBe(296);
    expect(tooltipLeft(100, 190, 200)).toBe(0);
  });
});
