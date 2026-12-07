/**
 * Visual baselines of the schedule card: three widths (phone, tablet, laptop) in the light and dark
 * theme. Run only in the Playwright Docker image (`make visual`), so fonts match CI.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../harness/ha-stub";
import "../../src/cards/schedule/schedule-card";
import { withDay } from "../../src/core/editing";
import type { Week } from "../../src/core/schedule";
import { FakeConnection, INFO, roomMessage } from "../data/fake-connection";
import { applyTheme } from "../harness/ha-stub";

const DAY = [
  { minute: 0, tenths: 180 },
  { minute: 360, tenths: 205 },
  { minute: 480, tenths: 190 },
  { minute: 930, tenths: 215 },
  { minute: 1350, tenths: 180 },
] as const;
const WEEKEND = [
  { minute: 0, tenths: 180 },
  { minute: 450, tenths: 210 },
  { minute: 1410, tenths: 180 },
] as const;
const WEEK: Week = withDay(withDay([DAY, DAY, DAY, DAY, DAY, DAY, DAY], 5, WEEKEND), 6, WEEKEND);
const ROOMS = {
  ...INFO,
  rooms: [
    { ...INFO.rooms[0], color: "orange" },
    {
      key: "sypialnia",
      name: "Sypialnia",
      color: "indigo",
      climate: ["climate.sypialnia"],
      temperature: null,
      heating: null,
    },
    {
      key: "lazienka",
      name: "Łazienka",
      color: "teal",
      climate: ["climate.lazienka"],
      temperature: null,
      heating: null,
    },
  ],
};

let card: HTMLElement | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(Date.UTC(2027, 0, 4, 9, 30)); // Monday 10:30 in Warsaw
});

afterEach(() => {
  card?.remove();
  vi.useRealTimers();
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 820, 1366]) {
    it(`${theme} ${String(width)} px`, async () => {
      applyTheme(theme);
      await page.viewport(width, 1800);
      const connection = new FakeConnection();
      const element = document.createElement("termoplan-schedule-card");
      element.style.cssText = `display:block;margin:8px;width:${String(width - 16)}px`;
      element.setConfig({ type: "custom:termoplan-schedule-card" });
      document.body.append(element);
      card = element;
      const climate = (temperature: number, current: number, action: string) => ({
        entity_id: "",
        state: "heat",
        attributes: {
          temperature,
          current_temperature: current,
          hvac_action: action,
          min_temp: 5,
          max_temp: 30,
        },
      });
      element.hass = {
        connection,
        language: "pl",
        locale: { language: "pl", time_format: "24" },
        states: {
          "climate.salon": climate(20.5, 20.1, "heating"),
          "climate.sypialnia": climate(18, 18.4, "idle"),
          "climate.lazienka": climate(21, 21.3, "idle"),
        },
      };
      await vi.waitFor(() => {
        expect(connection.push).not.toBeNull();
      });
      connection.push?.({
        type: "config",
        info: ROOMS,
        rooms: {
          salon: {
            ...roomMessage("salon", 3, WEEK),
            planned: 190,
            next: { at: "2027-01-04T14:30:00+00:00", tenths: 215 },
          },
          sypialnia: roomMessage("sypialnia", 1, WEEK),
          lazienka: roomMessage("lazienka", 1, WEEK),
        },
      });
      await vi.waitFor(async () => {
        await expect
          .element(page.elementLocator(element))
          .toMatchScreenshot(`schedule-${theme}-${String(width)}`);
      });
    });
  }
}
