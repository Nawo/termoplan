/** Visual baselines of the overview card (run in the Playwright Docker image: `make visual`). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../harness/ha-stub";
import "../../src/cards/overview/overview-card";
import type { Week } from "../../src/core/schedule";
import { FakeConnection, INFO, roomMessage } from "../data/fake-connection";
import { applyTheme } from "../harness/ha-stub";
import { roomHistory } from "../harness/history";

const NOW = Date.UTC(2027, 0, 4, 9, 30); // Monday 10:30 in Warsaw
const DAY = [
  { minute: 0, tenths: 180 },
  { minute: 360, tenths: 210 },
  { minute: 1320, tenths: 180 },
] as const;
const WEEK: Week = [DAY, DAY, DAY, DAY, DAY, DAY, DAY];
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
  vi.setSystemTime(NOW);
});

afterEach(() => {
  card?.remove();
  vi.useRealTimers();
});

const views = [
  { name: "house", config: { default_view: "house" } },
  { name: "rooms", config: { default_view: "rooms" } },
  { name: "heatmap", config: { default_view: "house", house_chart: "heatmap" } },
] as const;

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 820, 1366]) {
    for (const view of views) {
      if (view.name === "heatmap" && width !== 820) {
        continue;
      }
      it(`${view.name} ${theme} ${String(width)} px`, async () => {
        applyTheme(theme);
        await page.viewport(width, 2000);
        const connection = new FakeConnection();
        connection.reply = (message) => {
          const start = Date.parse(String(message["start"]));
          const end = Date.parse(String(message["end"]));
          const keys = (message["rooms"] as string[] | undefined) ?? ["salon"];
          return Promise.resolve({
            start,
            end,
            now: NOW,
            rooms: Object.fromEntries(keys.map((key) => [key, roomHistory(start, end)])),
            outdoor: null,
          });
        };
        const element = document.createElement("termoplan-overview-card");
        element.style.cssText = `display:block;margin:8px;width:${String(width - 16)}px`;
        element.setConfig({ type: "custom:termoplan-overview-card", ...view.config });
        document.body.append(element);
        card = element;
        const climate = (current: number, action: string) => ({
          entity_id: "",
          state: "heat",
          attributes: { temperature: 21, current_temperature: current, hvac_action: action },
        });
        element.hass = {
          connection,
          language: "pl",
          locale: { language: "pl", time_format: "24" },
          states: {
            "climate.salon": climate(20.4, "heating"),
            "climate.sypialnia": climate(18.6, "idle"),
            "climate.lazienka": climate(22.1, "idle"),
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
              planned: 210,
              next: { at: "2027-01-04T21:00:00+00:00", tenths: 180 },
            },
            sypialnia: roomMessage("sypialnia", 1, WEEK),
            lazienka: roomMessage("lazienka", 1, WEEK),
          },
        });
        await vi.waitFor(async () => {
          await expect
            .element(page.elementLocator(element))
            .toMatchScreenshot(`overview-${view.name}-${theme}-${String(width)}`);
        });
      });
    }
  }
}
