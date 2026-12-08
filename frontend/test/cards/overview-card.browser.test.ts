/** The overview card in a real browser against a fake connection that also serves history. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../harness/ha-stub";
import "../../src/cards/overview/overview-card";
import type { OverviewCard } from "../../src/cards/overview/overview-card";
import type { Week } from "../../src/core/schedule";
import type { HomeAssistant } from "../../src/data/hass";
import type { HouseChart } from "../../src/ui/house-chart";
import type { RoomChart } from "../../src/ui/room-chart";
import { FakeConnection, haError, INFO, roomMessage } from "../data/fake-connection";
import { applyTheme } from "../harness/ha-stub";
import { H, roomHistory } from "../harness/history";

// Monday 2027-01-04 10:00 in Warsaw (09:00 UTC); the day starts at 2027-01-03T23:00Z.
const NOW = Date.UTC(2027, 0, 4, 9, 0);
const DAY_START = Date.UTC(2027, 0, 3, 23, 0);
const DAY = [
  { minute: 0, tenths: 180 },
  { minute: 360, tenths: 210 },
  { minute: 1320, tenths: 180 },
] as const;
const WEEK: Week = [DAY, DAY, DAY, DAY, DAY, DAY, DAY];
const INFO2 = {
  ...INFO,
  rooms: [
    ...INFO.rooms,
    {
      key: "biuro",
      name: "Biuro",
      color: "teal",
      climate: ["climate.biuro"],
      temperature: null,
      heating: "switch.biuro",
    },
  ],
};

const mounted: HTMLElement[] = [];

interface Mounted {
  card: OverviewCard;
  root: ShadowRoot;
  connection: FakeConnection;
  requests: Record<string, unknown>[];
}

function must<T>(value: T | null | undefined, what = "element"): T {
  if (value === null || value === undefined) {
    throw new Error(`missing ${what}`);
  }
  return value;
}

async function mount(
  options: {
    config?: Record<string, unknown>;
    width?: number;
    historyError?: string;
    officeName?: string;
  } = {},
): Promise<Mounted> {
  const connection = new FakeConnection();
  const requests: Record<string, unknown>[] = [];
  connection.reply = (message) => {
    if (message["type"] !== "termoplan/history") {
      return Promise.resolve({});
    }
    requests.push(message);
    if (options.historyError !== undefined) {
      return haError(options.historyError, "");
    }
    const start = Date.parse(String(message["start"]));
    const end = Date.parse(String(message["end"]));
    const rooms = (message["rooms"] as string[] | undefined) ?? ["salon", "biuro"];
    return Promise.resolve({
      start,
      end,
      now: NOW,
      rooms: Object.fromEntries(rooms.map((key) => [key, roomHistory(start, end)])),
      outdoor: [[start, -20]],
    });
  };
  const card = document.createElement("termoplan-overview-card");
  card.style.display = "block";
  card.style.width = `${String(options.width ?? 820)}px`;
  card.setConfig({ type: "custom:termoplan-overview-card", ...options.config });
  document.body.append(card);
  mounted.push(card);
  const hass: HomeAssistant = {
    connection,
    language: "pl",
    locale: { language: "pl", time_format: "24" },
    states: {
      "climate.salon": {
        entity_id: "climate.salon",
        state: "heat",
        attributes: { temperature: 21, current_temperature: 20.4, hvac_action: "heating" },
      },
      "climate.biuro": {
        entity_id: "climate.biuro",
        state: "heat",
        attributes: { current_temperature: 19.1 },
      },
      "switch.biuro": { entity_id: "switch.biuro", state: "off", attributes: {} },
    },
  };
  card.hass = hass;
  await vi.waitFor(() => {
    expect(connection.push).not.toBeNull();
  });
  connection.push?.({
    type: "config",
    info: {
      ...INFO2,
      rooms: INFO2.rooms.map((r) =>
        r.key === "biuro" && options.officeName !== undefined
          ? { ...r, name: options.officeName }
          : r,
      ),
    },
    rooms: {
      salon: {
        ...roomMessage("salon", 3, WEEK),
        planned: 210,
        next: { at: "2027-01-04T21:00:00+00:00", tenths: 180 },
      },
      biuro: roomMessage("biuro", null, null),
    },
  });
  await settle(card);
  return { card, root: must(card.shadowRoot), connection, requests };
}

async function settle(card: OverviewCard): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
    await card.updateComplete;
    const charts =
      card.shadowRoot?.querySelectorAll<HouseChart | RoomChart>(
        "termoplan-house-chart, termoplan-room-chart",
      ) ?? [];
    await Promise.all([...charts].map((chart) => chart.updateComplete));
  }
}

function shadow(root: ShadowRoot, selector: string): ShadowRoot {
  return must(root.querySelector(selector)?.shadowRoot, selector);
}

beforeEach(() => {
  applyTheme("light");
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  for (const element of mounted.splice(0)) {
    element.remove();
  }
  vi.useRealTimers();
});

describe("whole house", () => {
  it("shows tiles and asks for today without measurements", async () => {
    const { root, requests } = await mount();

    const tiles = [...root.querySelectorAll(".tile")].map((tile) =>
      [".name", ".pill", ".t", ".m"].map((part) => tile.querySelector(part)?.textContent.trim()),
    );
    expect(tiles).toEqual([
      ["Salon", "grzeje", "20,4°", "cel 21,0° · 18,0° o 22:00"],
      ["Biuro", "nie grzeje", "19,1°", ""],
    ]);
    expect(requests[0]).toEqual({
      type: "termoplan/history",
      start: new Date(DAY_START).toISOString(),
      end: new Date(DAY_START + 24 * H).toISOString(),
      rooms: ["salon", "biuro"],
      measured_points: 0,
    });
    expect(root.querySelector(".legend .note")?.textContent).toContain("Dziś");
  });

  it("draws the setpoint until now, the plan afterwards and heating lanes", async () => {
    const { root } = await mount();
    const chart = shadow(root, "termoplan-house-chart");

    expect(chart.querySelectorAll("path")).toHaveLength(2);
    expect(chart.querySelector(".now-t")?.textContent).toBe("teraz");
    expect([...chart.querySelectorAll(".name")].map((n) => n.textContent)).toEqual([
      "Salon",
      "Biuro",
    ]);
    expect([...chart.querySelectorAll("text.ax")].map((t) => t.textContent)).toContain("1,5 h");
  });

  it("asks for other days, including a 23-hour DST day", async () => {
    vi.setSystemTime(Date.UTC(2027, 2, 29, 10)); // Monday after the spring change
    const { card, root, requests } = await mount();
    root.querySelector<HTMLButtonElement>('.days button[title^="niedziela"]')?.click();
    await settle(card);

    const last = must(requests.at(-1));
    expect(Date.parse(String(last["end"])) - Date.parse(String(last["start"]))).toBe(23 * H);
    expect(root.querySelector(".legend .note")?.textContent).toBe(
      "niedziela 28.03: zadana i grzanie z historii.",
    );
  });

  it("hides rooms in the line chart and switches to the heat map", async () => {
    const { card, root } = await mount();
    root.querySelectorAll<HTMLButtonElement>(".chips .chip")[1]?.click();
    await settle(card);
    expect(shadow(root, "termoplan-house-chart").querySelectorAll(".name")).toHaveLength(1);

    root.querySelectorAll<HTMLButtonElement>(".card-head .seg:not(.days) button")[3]?.click();
    await settle(card);
    const heatmap = shadow(root, "termoplan-house-chart");
    expect(heatmap.querySelectorAll(".name")).toHaveLength(2);
    expect(heatmap.querySelector(".val")?.textContent).toBe("18,0");
    expect(root.querySelector(".grad")).not.toBeNull();
  });

  it("shows every room's values at the pointer", async () => {
    const { card, root } = await mount();
    const svg = must(shadow(root, "termoplan-house-chart").querySelector("svg"));
    const rect = svg.getBoundingClientRect();
    const width = svg.viewBox.baseVal.width;
    // 07:30 local is 7.5 h into the day; the plot starts after the 156 px label column.
    const px = 156 + (7.5 / 24) * (width - 156 - 14);
    svg.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: rect.left + (px * rect.width) / width,
        clientY: rect.top + 50,
        bubbles: true,
      }),
    );
    await settle(card);

    const tip = shadow(root, "termoplan-house-chart")
      .querySelector(".tip")
      ?.textContent.replace(/\s+/g, " ")
      .trim();
    expect(tip).toMatch(/^pn 4\.01, 07:30 Salon ręcznie 23,0° Biuro ręcznie 23,0°$/);
  });

  it("opens a room's history from a tile", async () => {
    const { card, root, requests } = await mount();
    root.querySelectorAll<HTMLButtonElement>(".tile")[1]?.click();
    await settle(card);

    expect(root.querySelector(".rbtn[aria-checked=true]")?.textContent).toContain("Biuro");
    expect(requests.at(-1)).toMatchObject({ rooms: ["biuro"], measured_points: 720 });
  });

  it("reports a missing recorder", async () => {
    const { root } = await mount({ historyError: "recorder_unavailable" });
    expect(root.querySelector(".notice.error")?.textContent).toBe(
      "Historia wymaga integracji recorder.",
    );
  });
});

describe("rooms", () => {
  it("shows statistics, the chart and events for the range", async () => {
    const { card, root, requests } = await mount({ config: { default_view: "rooms" } });

    expect(requests[0]).toMatchObject({
      start: new Date(NOW - 24 * H).toISOString(),
      end: new Date(NOW).toISOString(),
      rooms: ["salon"],
    });
    const stats = [...root.querySelectorAll(".stat .v")].map((v) => v.textContent);
    expect(stats).toEqual(["1 h 30 min", "2", "± 0,50°", "1"]);
    const chart = shadow(root, "termoplan-room-chart");
    expect(chart.querySelector(".marker")?.textContent).toBe("ręcznie 23,0°");
    // The range starts on Sunday 3 January at 10:00; events come newest first.
    const events = [...root.querySelectorAll(".events li")].map((li) =>
      [...li.children].map((part) => part.textContent.trim()),
    );
    expect(events).toEqual([
      ["nd 3.01, 22:00", "Powrót do planu: naciśnięto „Wróć do planu”"],
      ["nd 3.01, 21:00", "Wstrzymano polecenia dla climate.salon: za dużo w ciągu godziny"],
      ["nd 3.01, 20:00", "Urządzenie climate.salon nie przyjęło 18,0°"],
      ["nd 3.01, 19:30", "Ustawiono 21,0° na climate.salon i włączono tryb grzania"],
      ["nd 3.01, 19:00", "Ustawiono 21,0° na climate.salon"],
      ["nd 3.01, 18:00", "Powrót do planu: zadana znów zgodna z planem"],
      ["nd 3.01, 17:00", "Zmiana zadanej na climate.salon: z 21,0° na 23,0°"],
    ]);

    root.querySelectorAll<HTMLButtonElement>(".card-head .seg button")[4]?.click();
    await settle(card);
    expect(
      Date.parse(String(requests.at(-1)?.["end"])) - Date.parse(String(requests.at(-1)?.["start"])),
    ).toBe(168 * H);
  });

  it("asks for history up to this very moment, not the last full minute", async () => {
    vi.setSystemTime(NOW + 42_000);
    const { requests } = await mount({ config: { default_view: "rooms" } });
    // A fresh instance may have only a state recorded seconds ago; it must be in range.
    expect(requests[0]?.["end"]).toBe(new Date(NOW + 42_000).toISOString());
  });

  it("refreshes data that includes now about every minute", async () => {
    const { card, requests } = await mount({ config: { default_view: "rooms" } });
    const before = requests.length;
    // The card's clock ticks every 30 s, so a refresh is due at the first tick after 60 s.
    await vi.advanceTimersByTimeAsync(91_000);
    await settle(card);
    expect(requests.length).toBeGreaterThan(before);
  });

  it("rejects an invalid configuration", () => {
    const card = document.createElement("termoplan-overview-card");
    expect(() => {
      card.setConfig({ type: "custom:termoplan-overview-card", history_range: "2w" });
    }).toThrow("Invalid Termoplan card configuration");
  });
});

describe("layout", () => {
  function overlaps(elements: Iterable<Element>): string[] {
    const items = [...elements]
      .map((e) => ({
        name: `${e.tagName}.${e.getAttribute("class") ?? ""} "${e.textContent.trim().slice(0, 14)}"`,
        r: e.getBoundingClientRect(),
      }))
      .filter(({ r }) => r.width > 0 && r.height > 0);
    const found: string[] = [];
    items.forEach((a, i) => {
      for (const b of items.slice(i + 1)) {
        if (
          a.r.left < b.r.right - 0.5 &&
          a.r.right > b.r.left + 0.5 &&
          a.r.top < b.r.bottom - 0.5 &&
          a.r.bottom > b.r.top + 0.5
        ) {
          found.push(`${a.name} × ${b.name}`);
        }
      }
    });
    return found;
  }

  it("asks to reload the page when the integration runs another version", async () => {
    const { root, connection } = await mount();
    connection.push?.({ type: "config", info: { ...INFO2, version: "9.9.9" }, rooms: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(root.querySelector('.notice[role="status"]')?.textContent).toContain(
      "Działa Termoplan 9.9.9",
    );
  });

  it("a long room name moves the heating badge below it instead of clipping it", async () => {
    const { root } = await mount({ width: 360, officeName: "Pokój gościnny na poddaszu" });
    const tile = must(root.querySelectorAll<HTMLElement>(".tile")[1]);
    const pill = must(tile.querySelector<HTMLElement>(".pill"));
    expect(pill.scrollWidth).toBeLessThanOrEqual(pill.clientWidth);
    expect(pill.getBoundingClientRect().right).toBeLessThanOrEqual(
      tile.getBoundingClientRect().right,
    );
    const name = must(tile.querySelector<HTMLElement>(".name span"));
    expect(name.textContent).toBe("Pokój gościnny na poddaszu");
  });

  for (const width of [300, 360, 390, 520, 820, 1100, 1400]) {
    it(`nothing overlaps or overflows at ${String(width)} px`, async () => {
      const { card, root } = await mount({ width });
      await vi.advanceTimersByTimeAsync(50);
      await settle(card);
      const house = shadow(root, "termoplan-house-chart");
      expect(overlaps(house.querySelectorAll("text"))).toEqual([]);
      expect(overlaps(root.querySelectorAll(".tile, .seg, .chip"))).toEqual([]);

      root.querySelectorAll<HTMLButtonElement>(".card-head .seg:not(.days) button")[3]?.click();
      await settle(card);
      const heatmap = shadow(root, "termoplan-house-chart");
      expect(overlaps(heatmap.querySelectorAll(".name, circle, text.ax"))).toEqual([]);

      root.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]?.click();
      await settle(card);
      await vi.advanceTimersByTimeAsync(50);
      await settle(card);
      const room = shadow(root, "termoplan-room-chart");
      expect(overlaps(room.querySelectorAll("text"))).toEqual([]);
      expect(overlaps(root.querySelectorAll(".stat"))).toEqual([]);
      const right = card.getBoundingClientRect().right;
      const overflowing = [...root.querySelectorAll(".card-in *")]
        .filter((e) => e.getBoundingClientRect().right > right + 0.5)
        .map((e) => e.tagName);
      expect(overflowing).toEqual([]);
    });
  }
});
