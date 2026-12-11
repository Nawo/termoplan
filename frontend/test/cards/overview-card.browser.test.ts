/** The overview card in a real browser against a fake connection that also serves history. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../harness/ha-stub";
import "../../src/cards/overview/overview-card";
import type { OverviewCard } from "../../src/cards/overview/overview-card";
import type { Week } from "../../src/core/schedule";
import type { HassEntity, HomeAssistant } from "../../src/data/hass";
import type { HouseChart } from "../../src/ui/house-chart";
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
    /** The office's climate entities (one by default). */
    officeClimate?: string[];
    /** A room's history in the reply; undefined leaves the room out. */
    history?: (key: string, start: number, end: number) => Record<string, unknown> | undefined;
    states?: Record<string, HassEntity>;
    /** Rooms the integration lists without sending their state. */
    stateless?: string[];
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
      rooms: Object.fromEntries(
        rooms.flatMap((key) => {
          const data = options.history ? options.history(key, start, end) : roomHistory(start, end);
          return data === undefined ? [] : [[key, data]];
        }),
      ),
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
      ...options.states,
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
        r.key === "biuro"
          ? {
              ...r,
              name: options.officeName ?? r.name,
              climate: options.officeClimate ?? r.climate,
            }
          : r,
      ),
    },
    rooms: Object.fromEntries(
      Object.entries({
        salon: {
          ...roomMessage("salon", 3, WEEK),
          planned: 210,
          next: { at: "2027-01-04T21:00:00+00:00", tenths: 180 },
        },
        biuro: roomMessage("biuro", null, null),
      }).filter(([key]) => !(options.stateless ?? []).includes(key)),
    ),
  });
  await settle(card);
  return { card, root: must(card.shadowRoot), connection, requests };
}

async function settle(card: OverviewCard): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
    await card.updateComplete;
    const charts = card.shadowRoot?.querySelectorAll<HouseChart>("termoplan-house-chart") ?? [];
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

describe("the day", () => {
  it("shows room chips and asks for the whole day of every room, with measurements", async () => {
    const { card, root, requests } = await mount();

    // Name and temperature; a heating room glows in its colour, named only for screen readers.
    const chips = [...root.querySelectorAll(".roomlist .rbtn")].map((chip) => [
      chip.querySelector(".rn")?.textContent,
      chip.querySelector(".tv")?.textContent,
      chip.classList.contains("heating"),
      chip.querySelector(".vh")?.textContent,
    ]);
    expect(chips).toEqual([
      ["Salon", "20,4°", true, ", grzeje"],
      ["Biuro", "19,1°", false, undefined],
    ]);
    expect(requests[0]).toEqual({
      type: "termoplan/history",
      start: new Date(DAY_START).toISOString(),
      end: new Date(DAY_START + 24 * H).toISOString(),
      rooms: ["salon", "biuro"],
      measured_points: 300,
    });
    // No heading of its own: the card shows a title only when one is configured.
    expect((root.querySelector("ha-card") as { header?: string } | null)?.header).toBeUndefined();
    expect(root.querySelector("h2")).toBeNull();
    const help = must(root.querySelector<HTMLDialogElement>("dialog.help"));
    expect(help.open).toBe(false);
    root.querySelector<HTMLButtonElement>(".topline .help-btn")?.click();
    await settle(card);
    expect(help.open).toBe(true);
    expect(help.textContent).toContain("Dziś");
    help.querySelector<HTMLButtonElement>(".btn.primary")?.click();
    expect(help.open).toBe(false);
  });

  it("shows a configured title as the card's header and closes the help from its backdrop", async () => {
    const { root } = await mount({ config: { title: "Ogrzewanie" } });
    expect((root.querySelector("ha-card") as { header?: string } | null)?.header).toBe(
      "Ogrzewanie",
    );
    const help = must(root.querySelector<HTMLDialogElement>("dialog.help"));
    root.querySelector<HTMLButtonElement>(".topline .help-btn")?.click();
    help.querySelector("p")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(help.open).toBe(true);
    help.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(help.open).toBe(false);
  });

  it("draws the setpoint until now, the plan afterwards and heating as a shared glow", async () => {
    const { root } = await mount();
    const chart = shadow(root, "termoplan-house-chart");

    expect(chart.querySelector(".now-t")?.textContent).toBe("teraz");
    // Both rooms heat at the same times, so each heating stretch is split into two halves.
    const glows = [...chart.querySelectorAll<SVGRectElement>(".glow")];
    expect(glows).toHaveLength(4);
    const [upper, lower] = glows.map((g) => ({
      y: Number(g.getAttribute("y")),
      h: Number(g.getAttribute("height")),
    }));
    expect(upper?.h).toBeCloseTo(lower?.h ?? 0);
    expect(lower?.y).toBeCloseTo((upper?.y ?? 0) + (upper?.h ?? 0));
    const legend = [...root.querySelectorAll(".chartfoot .legend span")].map((s) =>
      s.textContent.trim(),
    );
    expect(legend).toEqual(["zadana", "ręczna zmiana", "zmierzona", "grzanie"]);
    expect(chart.querySelectorAll("path.setpoint")).toHaveLength(2);
    expect(chart.querySelectorAll("path.measured")).toHaveLength(2);
  });

  it("asks for other days, including a 23-hour DST day", async () => {
    vi.setSystemTime(Date.UTC(2027, 2, 29, 10)); // Monday after the spring change
    const { card, root, requests } = await mount();
    root.querySelector<HTMLButtonElement>('.days button[title^="niedziela"]')?.click();
    await settle(card);

    const last = must(requests.at(-1));
    expect(Date.parse(String(last["end"])) - Date.parse(String(last["start"]))).toBe(23 * H);
    root.querySelector<HTMLButtonElement>(".topline .help-btn")?.click();
    await settle(card);
    expect(root.querySelector("dialog.help p")?.textContent).toBe(
      "niedziela 28.03: wszystko z historii.",
    );
  });

  it("chooses the rooms on the chart with the room chips, keeping at least one", async () => {
    const { card, root, requests } = await mount();
    const tiles = [...root.querySelectorAll<HTMLButtonElement>(".roomlist .rbtn")];
    const asked = requests.length;
    expect(tiles.map((tile) => tile.getAttribute("aria-pressed"))).toEqual(["true", "true"]);

    tiles[1]?.click();
    await settle(card);
    expect(tiles.map((tile) => tile.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(shadow(root, "termoplan-house-chart").querySelectorAll("path.setpoint")).toHaveLength(1);
    expect(root.querySelectorAll(".stats tbody tr")).toHaveLength(1);

    tiles[0]?.click();
    await settle(card);
    expect(tiles[0]?.getAttribute("aria-pressed")).toBe("true");
    // Every room's history is loaded already, so choosing rooms asks for nothing.
    expect(requests.length).toBe(asked);
  });

  it("starts with the rooms from chart_rooms", async () => {
    const { root } = await mount({ config: { chart_rooms: ["biuro"] } });
    const pressed = [...root.querySelectorAll(".roomlist .rbtn")].map((tile) =>
      tile.getAttribute("aria-pressed"),
    );
    expect(pressed).toEqual(["false", "true"]);
  });

  it("shows every room's values at the pointer", async () => {
    const { card, root } = await mount();
    const svg = must(shadow(root, "termoplan-house-chart").querySelector("svg"));
    const rect = svg.getBoundingClientRect();
    const width = svg.viewBox.baseVal.width;
    // 07:30 local is 7.5 h into the day; the plot starts after the 34 px temperature labels.
    const px = 34 + (7.5 / 24) * (width - 34 - 14);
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
    expect(tip).toMatch(/^pn 4\.01, 07:30 Salon ręcznie 23,0° 20,0° Biuro ręcznie 23,0° 20,0°$/);
  });

  it("reports a missing recorder", async () => {
    const { root } = await mount({ historyError: "recorder_unavailable" });
    expect(root.querySelector(".notice.error")?.textContent).toBe(
      "Historia wymaga integracji recorder.",
    );
  });
});

describe("numbers and events", () => {
  it("lists each shown room's numbers for the day", async () => {
    const { root } = await mount();
    const rows = [...root.querySelectorAll(".stats tbody tr")].map((row) =>
      [...row.children].map((cell) => cell.textContent.trim()),
    );
    expect(rows).toEqual([
      ["Salon", "1 h 30 min", "2", "± 0,5°", "1"],
      ["Biuro", "1 h 30 min", "2", "± 0,5°", "1"],
    ]);
  });

  it("lists the newest events first and shows the rest on request", async () => {
    const { card, root } = await mount();
    const listed = () =>
      [...root.querySelectorAll(".events li")].map((li) =>
        [...li.children]
          .map((part) => part.textContent.trim())
          .filter((part) => part !== "")
          .join(" "),
      );
    // Both rooms have seven events; the newest come first.
    expect(listed()).toHaveLength(8);
    expect(listed()[0]).toBe("12:00 Salon: powrót do planu (naciśnięto „Wróć do planu”)");
    const more = must(root.querySelector<HTMLButtonElement>(".more"));
    expect(more.textContent.trim()).toBe("Pokaż wszystkie (14)");

    more.click();
    await settle(card);
    expect(listed()).toHaveLength(14);
    // A room with one device needs no device name, and never an entity ID.
    expect(listed().at(-1)).toBe("07:00 Biuro: zmiana zadanej z 21,0° na 23,0°");
    expect(more.textContent.trim()).toBe("Pokaż mniej");
  });

  it("refreshes data that includes now about every minute", async () => {
    const { card, requests } = await mount();
    const before = requests.length;
    // The card's clock ticks every 30 s, so a refresh is due at the first tick after 60 s.
    await vi.advanceTimersByTimeAsync(91_000);
    await settle(card);
    expect(requests.length).toBeGreaterThan(before);
  });

  it("rejects an invalid configuration", () => {
    const card = document.createElement("termoplan-overview-card");
    expect(() => {
      card.setConfig({ type: "custom:termoplan-overview-card", chart_rooms: [] });
    }).toThrow("Invalid Termoplan card configuration");
  });
});

describe("edge cases", () => {
  it("renders nothing until Home Assistant hands it over", async () => {
    const card = document.createElement("termoplan-overview-card");
    card.setConfig({ type: "custom:termoplan-overview-card" });
    document.body.append(card);
    mounted.push(card);
    await card.updateComplete;
    expect(card.shadowRoot?.childElementCount).toBe(0);
  });

  it("explains a missing integration", async () => {
    const connection = new FakeConnection();
    connection.subscribeError = { code: "unknown_command" };
    const card = document.createElement("termoplan-overview-card");
    card.setConfig({ type: "custom:termoplan-overview-card" });
    document.body.append(card);
    mounted.push(card);
    card.hass = { connection, language: "pl", locale: { language: "pl" }, states: {} };
    await vi.waitFor(async () => {
      await card.updateComplete;
      expect(card.shadowRoot?.textContent).toContain(
        "Integracja Termoplan nie jest skonfigurowana",
      );
    });
  });

  it("reports rooms the card refers to but the integration lacks", async () => {
    const { root } = await mount({ config: { rooms: ["garaz"] } });
    expect(root.textContent).toContain("Nie skonfigurowano pomieszczeń");
  });

  it("shows all rooms when chart_rooms names none of them", async () => {
    const { root } = await mount({ config: { chart_rooms: ["garaz"] } });
    const pressed = [...root.querySelectorAll(".roomlist .rbtn")].map((t) =>
      t.getAttribute("aria-pressed"),
    );
    expect(pressed).toEqual(["true", "true"]);
  });

  it("reports a failed history request and tries again", async () => {
    const { card, root, requests } = await mount({ historyError: "unknown_error" });
    expect(root.querySelector(".notice.error")?.textContent).toBe(
      "Nie udało się wczytać historii.",
    );
    const asked = requests.length;
    await vi.advanceTimersByTimeAsync(91_000);
    await settle(card);
    expect(requests.length).toBeGreaterThan(asked);
  });

  it("copes with rooms without history, readings or state", async () => {
    const { root } = await mount({
      history: (key, start, end) => (key === "salon" ? roomHistory(start, end) : undefined),
      states: {
        "climate.biuro": { entity_id: "climate.biuro", state: "heat", attributes: {} },
        "switch.biuro": { entity_id: "switch.biuro", state: "unavailable", attributes: {} },
      },
      stateless: ["biuro"],
    });
    const office = must(root.querySelectorAll(".roomlist .rbtn")[1]);
    expect(office.querySelector(".tv")).toBeNull();
    expect(office.classList.contains("heating")).toBe(false);
    const rows = [...root.querySelectorAll(".stats tbody tr")].map((row) =>
      [...row.children].map((cell) => cell.textContent.trim()),
    );
    expect(rows[1]).toEqual(["Biuro", "0 h 00 min", "0", "—", "0"]);
  });

  it("names every kind of event, also with missing details", async () => {
    const event = (id: number, type: string, data: Record<string, unknown>) => ({
      id,
      at: new Date(DAY_START + id * H).toISOString(),
      room: "salon",
      type,
      data,
    });
    const { root } = await mount({
      history: (key, start, end) =>
        key === "salon"
          ? {
              ...roomHistory(start, end),
              events: [
                event(1, "schedule_changed", {}),
                event(2, "control_changed", { enabled: true }),
                event(3, "control_changed", { enabled: false }),
                event(4, "override_ended", { reason: "who knows" }),
                event(6, "override_ended", {}),
                event(5, "manual_change", { entity_id: "climate.salon" }),
                event(7, "window_opened", {}),
              ],
            }
          : { ...roomHistory(start, end), events: [] },
    });
    const texts = [...root.querySelectorAll(".events li")].map((li) =>
      li.textContent.replace(/\s+/g, " ").trim(),
    );
    expect(texts).toEqual([
      // A kind these cards do not know yet is shown by its name.
      "07:00Salon: window_opened",
      // Without a known reason, nothing dangles after "back to the plan".
      "06:00Salon: powrót do planu",
      "05:00Salon: zmiana zadanej z — na —",
      "04:00Salon: powrót do planu",
      "03:00Salon: wyłączono sterowanie",
      "02:00Salon: włączono sterowanie",
      "01:00Salon: zmieniono plan",
    ]);
  });

  it("names the device of a room with several, by its name in Home Assistant", async () => {
    const event = (id: number, type: string, data: Record<string, unknown>) => ({
      id,
      at: new Date(DAY_START + id * H).toISOString(),
      room: "biuro",
      type,
      data,
    });
    const { root } = await mount({
      officeClimate: ["climate.biuro", "climate.biuro_okno"],
      states: {
        "climate.biuro_okno": {
          entity_id: "climate.biuro_okno",
          state: "heat",
          attributes: { friendly_name: "Głowica przy oknie" },
        },
        "climate.biuro": {
          entity_id: "climate.biuro",
          state: "heat",
          attributes: { friendly_name: "" },
        },
      },
      history: (key, start, end) => ({
        ...roomHistory(start, end),
        events:
          key === "biuro"
            ? [
                event(1, "command", {
                  entity_id: "climate.biuro_okno",
                  tenths: 210,
                  hvac_mode: "heat",
                }),
                event(2, "command_failed", {
                  entity_id: "climate.biuro",
                  tenths: 180,
                  reason: "limited",
                }),
                event(3, "schedule_changed", {}),
              ]
            : [],
      }),
    });
    const texts = [...root.querySelectorAll(".events li")].map((li) =>
      li.textContent.replace(/\s+/g, " ").trim(),
    );
    expect(texts).toEqual([
      "03:00Biuro: zmieniono plan",
      // Without a name in Home Assistant, the entity ID is all there is.
      "02:00Biuro: wstrzymano polecenia (climate.biuro): za dużo w ciągu godziny",
      "01:00Biuro: ustawiono 21,0° (Głowica przy oknie) i włączono grzanie",
    ]);
  });

  it("says when a day has no events", async () => {
    const { root } = await mount({
      history: (_key, start, end) => ({ ...roomHistory(start, end), events: [] }),
    });
    expect(root.querySelector(".events .empty")?.textContent).toBe("Brak zdarzeń tego dnia.");
  });

  it("explains tomorrow in the help", async () => {
    const { card, root } = await mount();
    [...root.querySelectorAll<HTMLButtonElement>(".days button")].at(-1)?.click();
    root.querySelector<HTMLButtonElement>(".topline .help-btn")?.click();
    await settle(card);
    expect(root.querySelector("dialog.help p")?.textContent).toBe("Jutro (wtorek 5.01): sam plan.");
  });

  it("shows a hidden room again from its chip", async () => {
    const { card, root } = await mount();
    const office = must(root.querySelectorAll<HTMLButtonElement>(".roomlist .rbtn")[1]);
    office.click();
    await settle(card);
    office.click();
    await settle(card);
    expect(office.getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the results of the days on offer, not more", async () => {
    const { card, root, requests, connection } = await mount();
    const days = [...root.querySelectorAll<HTMLButtonElement>(".days button")];
    for (const day of days) {
      day.click();
      await settle(card);
    }
    const asked = requests.length;
    // Every past day is cached: going back asks for nothing.
    days[0]?.click();
    await settle(card);
    expect(requests.length).toBe(asked);

    // A plan change is a new result; the oldest one makes room for it.
    connection.push?.({ type: "room", room: { ...roomMessage("salon", 4, WEEK), planned: 210 } });
    await settle(card);
    days[1]?.click();
    await settle(card);
    expect(requests.length).toBe(asked + 2);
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

  it("shortens a very long room name instead of overflowing the card", async () => {
    const officeName = "Pokój gościnny na poddaszu od strony ogrodu i garażu";
    const { card, root } = await mount({ width: 300, officeName });
    const chip = must(root.querySelectorAll<HTMLElement>(".roomlist .rbtn")[1]);
    expect(chip.querySelector(".rn")?.textContent).toBe(officeName);
    expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(
      card.getBoundingClientRect().right,
    );
  });

  it("hides the day in numbers, the events, or both", async () => {
    const stats = await mount({ config: { show_events: false } });
    expect(stats.root.querySelector(".stats")).not.toBeNull();
    expect(stats.root.querySelector(".events")).toBeNull();
    const events = await mount({ config: { show_stats: false } });
    expect(events.root.querySelector(".stats")).toBeNull();
    expect(events.root.querySelector(".events")).not.toBeNull();
    const neither = await mount({ config: { show_stats: false, show_events: false } });
    expect(neither.root.querySelector(".below")).toBeNull();
  });

  for (const width of [300, 360, 390, 520, 820, 1100, 1400]) {
    it(`nothing overlaps or overflows at ${String(width)} px`, async () => {
      const { card, root } = await mount({ width });
      await vi.advanceTimersByTimeAsync(50);
      await settle(card);
      const house = shadow(root, "termoplan-house-chart");
      expect(overlaps(house.querySelectorAll("text"))).toEqual([]);
      expect(overlaps(root.querySelectorAll(".rbtn, .chartfoot > *, .below > *"))).toEqual([]);
      const right = card.getBoundingClientRect().right;
      const overflowing = [...root.querySelectorAll(".card-in *")]
        .filter((e) => e.getBoundingClientRect().right > right + 0.5)
        .map((e) => e.tagName);
      expect(overflowing).toEqual([]);
    });
  }

  for (const width of [300, 900]) {
    it(`wraps a long room name in the day's numbers at ${String(width)} px`, async () => {
      const { card, root } = await mount({
        width,
        officeName: "Pokój gościnny na poddaszu od strony ogrodu",
      });
      await vi.advanceTimersByTimeAsync(50);
      await settle(card);
      // Text running out of a cell does not move the cell's box; compare scroll widths too.
      const spilling = [...root.querySelectorAll<HTMLElement>(".stats th, .stats td")].filter(
        (cell) => cell.scrollWidth > cell.clientWidth + 1,
      );
      expect(spilling).toEqual([]);
      expect(overlaps(root.querySelectorAll(".stats th, .stats td"))).toEqual([]);
      const [stats, events] = [...root.querySelectorAll(".below > .box")].map((box) =>
        box.getBoundingClientRect(),
      );
      const table = must(root.querySelector(".stats")).getBoundingClientRect();
      expect(table.right).toBeLessThanOrEqual((stats?.right ?? 0) + 0.5);
      // Side by side on wide cards, stacked on narrow ones: never across the events.
      expect(
        overlaps([must(root.querySelector(".stats")), ...root.querySelectorAll(".events")]),
      ).toEqual([]);
      expect(events).toBeDefined();
    });
  }
});
