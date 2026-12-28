/**
 * The schedule card in a real browser, against a fake Home Assistant connection: rendering,
 * dragging, keyboard, the point list, copying, saving, conflicts and error states.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../harness/ha-stub";
import "../../src/cards/schedule/schedule-card";
import type { ScheduleCard } from "../../src/cards/schedule/schedule-card";
import { withDay } from "../../src/core/editing";
import { dumpWeek, type Week } from "../../src/core/schedule";
import type { HassEntity, HomeAssistant } from "../../src/data/hass";
import { SAVE_DELAY_MS } from "../../src/data/session";
import type { DayChart } from "../../src/ui/day-chart";
import type { WeekStrip } from "../../src/ui/week-strip";
import { FakeConnection, haError, INFO, roomMessage } from "../data/fake-connection";
import { applyTheme } from "../harness/ha-stub";

// Monday 2027-01-04, 05:00 in Warsaw.
const NOW = Date.UTC(2027, 0, 4, 4, 0);
const DAY = [
  { minute: 0, tenths: 180 },
  { minute: 360, tenths: 210 },
  { minute: 1320, tenths: 180 },
] as const;
const WEEK: Week = [DAY, DAY, DAY, DAY, DAY, DAY, DAY];

const TWO_ROOMS = {
  ...INFO,
  can_control: ["salon", "biuro"],
  rooms: [
    ...INFO.rooms,
    {
      key: "biuro",
      name: "Biuro",
      color: null,
      climate: ["climate.biuro"],
      temperature: "sensor.biuro",
      heating: "switch.biuro",
    },
  ],
};

function states(): Record<string, HassEntity> {
  return {
    "climate.salon": {
      entity_id: "climate.salon",
      state: "heat",
      attributes: {
        temperature: 20,
        current_temperature: 20.5,
        hvac_action: "heating",
        min_temp: 5,
        max_temp: 30,
      },
    },
    "climate.biuro": { entity_id: "climate.biuro", state: "heat", attributes: { temperature: 19 } },
    "sensor.biuro": { entity_id: "sensor.biuro", state: "19.4", attributes: {} },
    "switch.biuro": { entity_id: "switch.biuro", state: "off", attributes: {} },
  };
}

/** The value, or a test failure naming what is missing. */
function must<T>(value: T | null | undefined, what = "element"): T {
  if (value === null || value === undefined) {
    throw new Error(`missing ${what}`);
  }
  return value;
}

interface Mounted {
  card: ScheduleCard;
  root: ShadowRoot;
  connection: FakeConnection;
  toasts: string[];
}

const mounted: HTMLElement[] = [];

async function mount(
  options: {
    config?: Record<string, unknown>;
    info?: unknown;
    rooms?: unknown[];
    width?: number;
    states?: Record<string, HassEntity>;
  } = {},
): Promise<Mounted> {
  const connection = new FakeConnection();
  let rev = 3;
  connection.reply = () => Promise.resolve({ rev: ++rev });
  const card = document.createElement("termoplan-schedule-card");
  card.style.display = "block";
  card.style.width = `${String(options.width ?? 820)}px`;
  card.setConfig({ type: "custom:termoplan-schedule-card", ...options.config });
  document.body.append(card);
  mounted.push(card);
  const toasts: string[] = [];
  card.addEventListener("hass-notification", (event) => {
    toasts.push((event as CustomEvent<{ message: string }>).detail.message);
  });
  const hass: HomeAssistant = {
    connection,
    language: "pl",
    locale: { language: "pl", time_format: "24" },
    states: { ...states(), ...options.states },
  };
  card.hass = hass;
  await vi.waitFor(() => {
    expect(connection.push).not.toBeNull();
  });
  const rooms = options.rooms ?? [roomMessage("salon", 3, WEEK)];
  connection.push?.({
    type: "config",
    info: options.info ?? INFO,
    rooms: Object.fromEntries(rooms.map((room) => [(room as { key: string }).key, room])),
  });
  await settle(card);
  return { card, root: must(card.shadowRoot, "shadow root"), connection, toasts };
}

async function settle(card: ScheduleCard): Promise<void> {
  await card.updateComplete;
  const children =
    card.shadowRoot?.querySelectorAll<DayChart | WeekStrip>(
      "termoplan-day-chart, termoplan-week-strip",
    ) ?? [];
  await Promise.all([...children].map((child) => child.updateComplete));
  await card.updateComplete;
}

function chart(root: ShadowRoot): ShadowRoot {
  const element = root.querySelector("termoplan-day-chart");
  return must(element?.shadowRoot, "chart");
}

function lastSaved(connection: FakeConnection): Record<string, unknown> | undefined {
  return connection.sent.filter((m) => m["type"] === "termoplan/schedule/set").at(-1);
}

function savedMonday(connection: FakeConnection): unknown {
  return (lastSaved(connection)?.["week"] as Record<string, unknown> | undefined)?.["mon"];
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

describe("rendering", () => {
  it("shows the room, today's plan and the week", async () => {
    const { root } = await mount({
      rooms: [
        {
          ...roomMessage("salon", 3, WEEK),
          next: { at: "2027-01-04T05:00:00+00:00", tenths: 210 },
        },
      ],
    });

    // One room still gets its chip: it is where the room's temperature is shown.
    const chips = [...root.querySelectorAll(".rbtn")].map((b) =>
      b.textContent.replace(/\s+/g, " ").trim(),
    );
    expect(chips).toEqual(["Salon20,5°, grzeje"]);
    expect(root.querySelector(".status")).toBeNull();
    // The day is named in the week box, not above the chart.
    expect(root.querySelector(".b-week h3")?.textContent.trim()).toBe(
      "Tydzień (poniedziałek, dziś)",
    );
    expect(chart(root).querySelectorAll(".pt")).toHaveLength(3);
    expect(chart(root).querySelector(".now-t")?.textContent).toBe("teraz 05:00");
    expect(root.querySelectorAll(".prow")).toHaveLength(3);
    expect(root.querySelector(".obs")?.textContent).toContain("Tryb obserwacji");
  });

  it("lists rooms and switches between them", async () => {
    const { card, root } = await mount({
      info: TWO_ROOMS,
      rooms: [roomMessage("salon", 3, WEEK), roomMessage("biuro", 1)],
    });
    const buttons = root.querySelectorAll<HTMLButtonElement>(".rbtn");

    expect([...buttons].map((b) => b.querySelector(".tv")?.textContent)).toEqual([
      "20,5°",
      "19,4°",
    ]);
    buttons[1]?.click();
    await settle(card);

    expect(root.querySelector(".rbtn[aria-checked=true]")?.textContent).toContain("Biuro");
    expect(root.querySelectorAll(".prow")).toHaveLength(1);
  });

  it("respects the card's room list and default room", async () => {
    const { root } = await mount({
      info: TWO_ROOMS,
      rooms: [roomMessage("salon", 3, WEEK), roomMessage("biuro", 1)],
      config: { rooms: ["biuro"], default_room: "biuro" },
    });
    expect([...root.querySelectorAll(".rbtn")].map((b) => b.getAttribute("aria-checked"))).toEqual([
      "true",
    ]);
    expect(root.querySelector(".rbtn")?.textContent).toContain("Biuro");
  });

  it("uses six-hour ticks on narrow cards", async () => {
    const { root } = await mount({ width: 360 });
    const labels = [...chart(root).querySelectorAll("text.ax")].map((t) => t.textContent);
    expect(labels).toContain("6");
    expect(labels).not.toContain("03:00");
  });
});

describe("editing on the chart", () => {
  it("drags a point and saves after the drag", async () => {
    const { card, root, connection } = await mount();
    const svg = must(chart(root).querySelector("svg"));
    const point = must(chart(root).querySelectorAll(".pt circle.dot")[1]);
    const start = point.getBoundingClientRect();
    const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
    const pointer = { pointerId: 1, bubbles: true, composed: true, button: 0 };

    const cx = start.x + start.width / 2;
    const cy = start.y + start.height / 2;
    point.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: cx, clientY: cy }));
    // One hour to the right and two degrees up: the time axis spans the width minus the margins
    // (38 + 14 px), the value axis 10–26 °C over the height minus the margins (26 + 28 px).
    const dx = (60 / 1440) * (svg.viewBox.baseVal.width - 52) * scale;
    const dy = (20 / 160) * (290 - 54) * scale;
    svg.dispatchEvent(
      new PointerEvent("pointermove", {
        ...pointer,
        clientX: cx + dx,
        clientY: cy - dy,
      }),
    );
    await settle(card);
    expect(root.querySelectorAll<HTMLInputElement>(".prow input[type=time]")[1]?.value).toBe(
      "07:00",
    );
    expect(lastSaved(connection)).toBeUndefined();

    svg.dispatchEvent(new PointerEvent("pointerup", pointer));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

    expect(savedMonday(connection)).toEqual([
      { minute: 0, tenths: 180 },
      { minute: 420, tenths: 230 },
      { minute: 1320, tenths: 180 },
    ]);
    expect(lastSaved(connection)?.["base_rev"]).toBe(3);
  });

  it("moves, raises and removes the focused point with the keyboard", async () => {
    const { card, root, connection } = await mount();
    const point = must(chart(root).querySelectorAll<SVGGElement>(".pt")[1]);
    point.focus();
    await settle(card);
    const key = (k: string, shiftKey = false) => {
      (chart(root).activeElement ?? point).dispatchEvent(
        new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, composed: true }),
      );
    };

    key("ArrowRight", true);
    await settle(card);
    key("ArrowUp");
    await settle(card);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(savedMonday(connection)).toEqual([
      { minute: 0, tenths: 180 },
      { minute: 420, tenths: 215 },
      { minute: 1320, tenths: 180 },
    ]);
    expect(chart(root).activeElement?.getAttribute("data-index")).toBe("1");

    key("Delete");
    await settle(card);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(savedMonday(connection)).toEqual([
      { minute: 0, tenths: 180 },
      { minute: 1320, tenths: 180 },
    ]);
  });

  it("adds a point with a double click and refuses one on top of another", async () => {
    const { card, root, connection, toasts } = await mount();
    const svg = must(chart(root).querySelector("svg"));
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / svg.viewBox.baseVal.width;
    const x = (minute: number) =>
      rect.x + (38 + (minute / 1440) * (svg.viewBox.baseVal.width - 52)) * scale;
    const y = rect.y + 150 * scale;

    svg.dispatchEvent(new MouseEvent("dblclick", { clientX: x(720), clientY: y, bubbles: true }));
    await settle(card);
    svg.dispatchEvent(new MouseEvent("dblclick", { clientX: x(721), clientY: y, bubbles: true }));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

    expect((savedMonday(connection) as unknown[]).length).toBe(4);
    expect(toasts).toEqual(["W tym miejscu jest już punkt"]);
  });
});

describe("the point list", () => {
  it("edits times and values", async () => {
    const { card, root, connection, toasts } = await mount();
    const rows = () => root.querySelectorAll(".prow");
    const time = (row: number) =>
      must(rows()[row]?.querySelector<HTMLInputElement>("input[type=time]"));
    const value = (row: number) =>
      must(rows()[row]?.querySelector<HTMLInputElement>("input[inputmode=decimal]"));

    time(2).value = "05:30";
    time(2).dispatchEvent(new Event("change"));
    await settle(card);
    expect(
      [...rows()].map((r) => r.querySelector<HTMLInputElement>("input[type=time]")?.value),
    ).toEqual(["00:00", "05:30", "06:00"]);

    time(1).value = "06:00";
    time(1).dispatchEvent(new Event("change"));
    await settle(card);
    expect(toasts.at(-1)).toBe("Punkt o 06:00 już istnieje");
    expect(time(1).value).toBe("05:30");

    value(2).value = "22,3";
    value(2).dispatchEvent(new Event("change"));
    await settle(card);
    expect(value(2).value).toBe("22,5");
    value(2).value = "abc";
    value(2).dispatchEvent(new Event("change"));
    await settle(card);
    expect(value(2).value).toBe("22,5");

    rows()[0]?.querySelectorAll<HTMLButtonElement>(".ib")[1]?.click();
    await settle(card);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(savedMonday(connection)).toEqual([
      { minute: 0, tenths: 185 },
      { minute: 330, tenths: 180 },
      { minute: 360, tenths: 225 },
    ]);
    expect(time(0).disabled).toBe(true);
  });

  it("adds in the largest gap and removes points", async () => {
    const { card, root, connection, toasts } = await mount();
    root.querySelector<HTMLButtonElement>(".b-points .box-head .btn")?.click();
    await settle(card);
    expect(
      root.querySelectorAll(".prow")[2]?.querySelector<HTMLInputElement>("input[type=time]")?.value,
    ).toBe("14:00");

    root.querySelectorAll(".prow")[1]?.querySelector<HTMLButtonElement>(".del")?.click();
    await settle(card);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

    expect(savedMonday(connection)).toEqual([
      { minute: 0, tenths: 180 },
      { minute: 840, tenths: 210 },
      { minute: 1320, tenths: 180 },
    ]);
    expect(toasts).toEqual(["Usunięto punkt"]);
  });
});

describe("folded parts", () => {
  it("shows the help in a dialog when asked", async () => {
    const { root } = await mount();
    const help = must(root.querySelector<HTMLDialogElement>("dialog.help"));
    expect(help.open).toBe(false);

    const button = must(root.querySelector<HTMLButtonElement>(".topline .help-btn"));
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    button.click();

    expect(help.open).toBe(true);
    expect(help.querySelector("h3")?.textContent).toBe("Pomoc");
    expect(help.textContent).toContain("Przeciągnij punkt");
    help.querySelector<HTMLButtonElement>(".btn.primary")?.click();
    expect(help.open).toBe(false);
  });

  it("closes the copy dialog without changes, by its button or the backdrop", async () => {
    const { root, connection } = await mount();
    const dialog = must(root.querySelector<HTMLDialogElement>("dialog.copy"));
    root.querySelector<HTMLButtonElement>(".copy-open")?.click();
    dialog.querySelector<HTMLButtonElement>(".btn.cancel")?.click();
    expect(dialog.open).toBe(false);

    root.querySelector<HTMLButtonElement>(".copy-open")?.click();
    // A click inside the content keeps it open; one on the dialog itself is the backdrop.
    dialog.querySelector("h3")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(dialog.open).toBe(true);
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(dialog.open).toBe(false);
    expect(lastSaved(connection)).toBeUndefined();
  });
});

describe("week and copying", () => {
  it("chooses a day in the week strip and copies it to workdays", async () => {
    const changed = withDay(WEEK, 6, [{ minute: 0, tenths: 160 }]);
    const { card, root, connection, toasts } = await mount({
      rooms: [roomMessage("salon", 3, changed)],
    });
    const week = must(root.querySelector("termoplan-week-strip")?.shadowRoot);
    week
      .querySelectorAll<SVGGElement>(".row")[6]
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle(card);
    expect(root.querySelector(".b-week h3")?.textContent.trim()).toBe("Tydzień (niedziela)");
    const dialog = must(root.querySelector<HTMLDialogElement>("dialog.copy"));
    expect(dialog.open).toBe(false);
    root.querySelector<HTMLButtonElement>(".copy-open")?.click();
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector("h3")?.textContent).toBe("Kopiuj plan z niedzieli na:");
    const copy = must(dialog.querySelector<HTMLButtonElement>(".btn.primary"));
    const boxes = [...dialog.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    const links = [...dialog.querySelectorAll<HTMLButtonElement>(".btn.link")];
    const checked = () => boxes.map((box) => box.checked);
    // Nothing chosen: nothing to copy.
    expect(copy.disabled).toBe(true);
    boxes[0]?.click();
    await settle(card);
    expect(copy.disabled).toBe(false);
    boxes[0]?.click();
    await settle(card);
    expect(copy.disabled).toBe(true);
    // The shortcuts leave out the day being copied (Sunday).
    links[1]?.click();
    await settle(card);
    expect(checked()).toEqual([false, false, false, false, false, true]);
    links[2]?.click();
    await settle(card);
    expect(checked()).toEqual([true, true, true, true, true, true]);
    links[0]?.click();
    await settle(card);
    expect(checked()).toEqual([true, true, true, true, true, false]);
    copy.click();
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

    expect(toasts.at(-1)).toBe("Skopiowano na: Pn, Wt, Śr, Cz, Pt");
    expect(dialog.open).toBe(false);
    const sunday = changed[6];
    expect(lastSaved(connection)?.["week"]).toEqual(
      dumpWeek([sunday, sunday, sunday, sunday, sunday, WEEK[5], sunday]),
    );
  });
});

describe("saving and conflicts", () => {
  it("shows the save state", async () => {
    const { card, root, connection } = await mount();
    let release: (value: unknown) => void = () => undefined;
    connection.reply = () => new Promise((resolve) => (release = resolve));
    root.querySelectorAll(".prow")[1]?.querySelectorAll<HTMLButtonElement>(".ib")[1]?.click();
    await settle(card);
    expect(root.querySelector(".save")?.textContent).toBe("Niezapisane zmiany");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle(card);
    expect(root.querySelector(".save")?.textContent).toBe("Zapisywanie…");
    release({ rev: 4 });
    await vi.advanceTimersByTimeAsync(0);
    await settle(card);
    expect(root.querySelector(".save")?.textContent).toBe("Zapisano");
  });

  it("reports a failed save and retries", async () => {
    const { card, root, connection } = await mount();
    connection.reply = () => haError("unauthorized", "no");
    root.querySelectorAll(".prow")[1]?.querySelectorAll<HTMLButtonElement>(".ib")[1]?.click();
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle(card);
    expect(root.querySelector(".save")?.textContent).toContain(
      "plany mogą zmieniać tylko administratorzy",
    );
    connection.reply = () => Promise.resolve({ rev: 9 });
    root.querySelector<HTMLButtonElement>(".save .btn")?.click();
    await vi.advanceTimersByTimeAsync(0);
    await settle(card);
    expect(root.querySelector(".save")?.textContent).toBe("Zapisano");
  });

  it("can load the other version of a conflicting change", async () => {
    const { card, root, connection } = await mount();
    root.querySelectorAll(".prow")[1]?.querySelectorAll<HTMLButtonElement>(".ib")[1]?.click();
    await settle(card);
    const theirs = withDay(WEEK, 0, [{ minute: 0, tenths: 170 }]);
    connection.push?.({ type: "room", room: roomMessage("salon", 4, theirs) });
    await settle(card);

    root
      .querySelector(".notice.warn")
      ?.querySelector<HTMLButtonElement>(".btn:not(.primary)")
      ?.click();
    await settle(card);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(lastSaved(connection)).toBeUndefined();
    expect(root.querySelectorAll(".prow")).toHaveLength(1);
  });

  it("lets the user resolve a conflicting change made elsewhere", async () => {
    const { card, root, connection } = await mount();
    root.querySelectorAll(".prow")[1]?.querySelectorAll<HTMLButtonElement>(".ib")[1]?.click();
    await settle(card);
    const theirs = withDay(WEEK, 0, [{ minute: 0, tenths: 170 }]);
    connection.push?.({ type: "room", room: roomMessage("salon", 4, theirs) });
    await settle(card);

    const notice = root.querySelector(".notice.warn");
    expect(notice?.textContent).toContain("Plan na: poniedziałek zmieniono");
    notice?.querySelector<HTMLButtonElement>(".btn.primary")?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(lastSaved(connection)?.["base_rev"]).toBe(4);
    expect(savedMonday(connection)).toEqual([
      { minute: 0, tenths: 180 },
      { minute: 360, tenths: 215 },
      { minute: 1320, tenths: 180 },
    ]);
  });
});

describe("details", () => {
  it("renders nothing until Home Assistant hands it over", async () => {
    const card = document.createElement("termoplan-schedule-card");
    card.setConfig({ type: "custom:termoplan-schedule-card" });
    document.body.append(card);
    mounted.push(card);
    await card.updateComplete;
    expect(card.shadowRoot?.childElementCount).toBe(0);
  });

  it("moves the now line with the clock", async () => {
    const { card, root } = await mount();
    await vi.advanceTimersByTimeAsync(31_000);
    await settle(card);
    expect(chart(root).querySelector(".now-t")?.textContent).toBe("teraz 05:00");
    await vi.advanceTimersByTimeAsync(30_000);
    await settle(card);
    expect(chart(root).querySelector(".now-t")?.textContent).toBe("teraz 05:01");
  });

  it("drops the observation notice when Termoplan controls devices", async () => {
    const { root } = await mount({ info: { ...INFO, observation_only: false } });
    expect(root.querySelector(".obs")).toBeNull();
  });

  it("selects a point from the list, lowers it and refuses an empty time", async () => {
    const { card, root, connection } = await mount();
    const row = must(root.querySelectorAll<HTMLElement>(".prow")[1]);
    row.click();
    await settle(card);
    expect(row.classList.contains("sel")).toBe(true);

    row.querySelectorAll<HTMLButtonElement>(".ib")[0]?.click();
    await settle(card);
    expect(row.querySelector<HTMLInputElement>("input[inputmode=decimal]")?.value).toBe("20,5");

    const time = must(row.querySelector<HTMLInputElement>("input[type=time]"));
    time.value = "";
    time.dispatchEvent(new Event("change"));
    await settle(card);
    expect(time.value).toBe("06:00");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(savedMonday(connection)).toEqual([
      { minute: 0, tenths: 180 },
      { minute: 360, tenths: 205 },
      { minute: 1320, tenths: 180 },
    ]);
  });

  it("ignores chart events that do not apply", async () => {
    const { card, root, connection } = await mount();
    const day = must(root.querySelector("termoplan-day-chart"));
    day.dispatchEvent(new CustomEvent("tp-commit"));
    day.dispatchEvent(new CustomEvent("tp-nudge", { detail: { index: 9, minutes: 5, steps: 0 } }));
    await settle(card);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(lastSaved(connection)).toBeUndefined();
  });

  it("shows no temperature for a room that measures nothing", async () => {
    const { root } = await mount({
      info: TWO_ROOMS,
      rooms: [roomMessage("salon", 3, WEEK), roomMessage("biuro", 1)],
      states: { "sensor.biuro": { entity_id: "sensor.biuro", state: "unknown", attributes: {} } },
    });
    expect(root.querySelectorAll(".rbtn")[1]?.querySelector(".tv")).toBeNull();
  });

  it("reports a room the integration lists without a state", async () => {
    const { card, root, connection } = await mount();
    connection.push?.({ type: "config", info: INFO, rooms: {} });
    await settle(card);
    expect(root.querySelector(".notice.warn")?.textContent).toContain("salon");
  });

  it("starts a new plan at 20 °C when the device reports no setpoint", async () => {
    const { card, root, connection } = await mount({
      rooms: [roomMessage("salon", null, null)],
      states: { "climate.salon": { entity_id: "climate.salon", state: "heat", attributes: {} } },
    });
    root.querySelector<HTMLButtonElement>(".notice .btn.primary")?.click();
    await settle(card);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(lastSaved(connection)).toMatchObject({ week: { mon: [{ minute: 0, tenths: 200 }] } });
  });

  it("offers no plan to read-only users", async () => {
    const { root } = await mount({
      info: { ...INFO, can_edit: false },
      rooms: [roomMessage("salon", null, null)],
    });
    expect(root.querySelector(".notice .btn.primary")).toBeNull();
  });
});

describe("control", () => {
  const control = (root: ShadowRoot) => must(root.querySelector<HTMLButtonElement>(".ctl .switch"));
  const hint = (root: ShadowRoot) => root.querySelector("#ctl-hint")?.textContent;
  const controlCalls = (connection: FakeConnection) =>
    connection.sent.filter((m) => m["type"] === "termoplan/control/set");
  const chip = (root: ShadowRoot, name: string) =>
    must(
      [...root.querySelectorAll<HTMLButtonElement>(".rbtn")].find((b) =>
        b.textContent.includes(name),
      ),
    );

  it("switches the room's control from the card and shows what it means", async () => {
    const { card, root, connection, toasts } = await mount({
      info: { ...INFO, observation_only: false },
    });
    expect(control(root).getAttribute("aria-checked")).toBe("false");
    expect(hint(root)).toBe("Termoplan tylko obserwuje to pomieszczenie.");

    let answer: (value: unknown) => void = () => undefined;
    connection.reply = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    control(root).click();
    await settle(card);
    // Waits for the answer: a second click sends nothing.
    expect(control(root).getAttribute("aria-disabled")).toBe("true");
    control(root).click();
    await settle(card);
    expect(controlCalls(connection)).toEqual([
      { type: "termoplan/control/set", room: "salon", enabled: true },
    ]);
    // Home Assistant sends the room's new state before the answer.
    connection.push?.({ type: "room", room: { ...roomMessage("salon", 3, WEEK), control: true } });
    await settle(card);
    answer({ control: true });
    await settle(card);

    expect(control(root).getAttribute("aria-disabled")).toBe("false");
    expect(control(root).getAttribute("aria-checked")).toBe("true");
    expect(hint(root)).toBe("Termoplan ustawia urządzenia w tym pomieszczeniu według planu.");
    expect(toasts).toEqual([]);
  });

  it("keeps the keyboard focus on the switch, and switches from its label", async () => {
    const { card, root, connection } = await mount();
    control(root).focus();
    control(root).click();
    await settle(card);
    expect(root.activeElement).toBe(control(root));

    must(root.querySelector<HTMLLabelElement>(".ctl-label")).click();
    await settle(card);
    expect(controlCalls(connection)).toHaveLength(2);
  });

  it("follows the chosen room, and waits only for the room that was switched", async () => {
    const { card, root, connection, toasts } = await mount({
      info: TWO_ROOMS,
      rooms: [{ ...roomMessage("salon", 3, WEEK), control: true }, roomMessage("biuro", 3, WEEK)],
    });
    expect(control(root).getAttribute("aria-checked")).toBe("true");
    let fail: (reason: unknown) => void = () => undefined;
    connection.reply = () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      });
    control(root).click();
    await settle(card);

    chip(root, "Biuro").click();
    await settle(card);
    expect(control(root).getAttribute("aria-checked")).toBe("false");
    expect(control(root).getAttribute("aria-disabled")).toBe("false");
    chip(root, "Salon").click();
    await settle(card);
    expect(control(root).getAttribute("aria-disabled")).toBe("true");

    fail({ code: "unauthorized", message: "no" });
    await settle(card);
    expect(controlCalls(connection)).toEqual([
      { type: "termoplan/control/set", room: "salon", enabled: false },
    ]);
    expect(toasts).toEqual([
      "Salon: nie przełączono sterowania (brak uprawnień do sterowania tym pomieszczeniem)",
    ]);
  });

  it("says control waits while the integration only observes", async () => {
    const { root } = await mount({ rooms: [{ ...roomMessage("salon", 3, WEEK), control: true }] });
    expect(hint(root)).toBe(
      "Włączone, ale tryb obserwacji w ustawieniach integracji wstrzymuje polecenia.",
    );
  });

  it("tells when the connection failed", async () => {
    const { card, root, connection, toasts } = await mount();
    connection.reply = () => haError(null);
    control(root).click();
    await settle(card);

    expect(toasts).toEqual([
      "Salon: nie przełączono sterowania (brak połączenia z Home Assistant; stan odświeży się po połączeniu)",
    ]);
    expect(control(root).getAttribute("aria-checked")).toBe("false");
  });

  it("is off limits to users without the permissions, and absent with older integrations", async () => {
    const readOnly = await mount({ info: { ...INFO, can_edit: false } });
    expect(control(readOnly.root).disabled).toBe(true);
    const denied = await mount({ info: { ...INFO, can_control: [] } });
    expect(control(denied.root).disabled).toBe(true);
    expect(hint(denied.root)).toBe(
      "Nie masz w Home Assistant uprawnień do sterowania tym pomieszczeniem.",
    );
    const newer = await mount({ info: { ...INFO, api_version: INFO.api_version + 1 } });
    expect(control(newer.root).disabled).toBe(true);
    const old = await mount({ info: { ...INFO, can_control: undefined } });
    expect(old.root.querySelector(".ctl")).toBeNull();
  });
});

describe("states", () => {
  it("is read-only for users who may not edit", async () => {
    const { root } = await mount({ info: { ...INFO, can_edit: false } });
    expect(root.textContent).toContain("Plany i sterowanie mogą zmieniać tylko administratorzy.");
    expect(root.querySelector(".b-copy")).toBeNull();
    expect(root.querySelector(".copy-open")).toBeNull();
    expect(root.querySelector(".b-points .box-head .btn")).toBeNull();
    expect(chart(root).querySelector(".pt")?.getAttribute("tabindex")).toBe("-1");
    // Its help leaves out how to edit and keeps how to read the week.
    const help = root.querySelector("dialog.help");
    expect(help?.textContent).not.toContain("Przeciągnij punkt");
    expect(help?.textContent).toContain("Kliknij dzień w sekcji „Tydzień”");
  });

  it("offers to create a plan for a room without one", async () => {
    const { card, root, connection } = await mount({ rooms: [roomMessage("salon", null, null)] });
    expect(root.textContent).toContain("Salon nie ma jeszcze planu.");
    root.querySelector<HTMLButtonElement>(".notice .btn.primary")?.click();
    await settle(card);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(lastSaved(connection)).toMatchObject({
      base_rev: 0,
      week: { mon: [{ minute: 0, tenths: 200 }] },
    });
  });

  it("asks for a restart after an update of the integration", async () => {
    const { root } = await mount({ info: { ...INFO, api_version: INFO.api_version + 1 } });
    expect(root.querySelector("[role=alert]")?.textContent).toContain(
      "Uruchom ponownie Home Assistant",
    );
  });

  it("explains a missing integration", async () => {
    const connection = new FakeConnection();
    connection.subscribeError = { code: "unknown_command" };
    const card = document.createElement("termoplan-schedule-card");
    card.setConfig({ type: "custom:termoplan-schedule-card" });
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

  it("rejects an invalid configuration", () => {
    const card = document.createElement("termoplan-schedule-card");
    expect(() => {
      card.setConfig({ type: "custom:termoplan-schedule-card", snap_minutes: 7 });
    }).toThrow("Invalid Termoplan card configuration");
  });
});

describe("layout", () => {
  interface Named {
    name: string;
    rect: DOMRect;
  }

  /** Boxes of rendered elements, named for failure messages; hidden (zero-sized) ones are skipped. */
  function boxes(elements: Iterable<Element>): Named[] {
    return [...elements]
      .map((e) => ({
        name: `${e.tagName.toLowerCase()}.${e.getAttribute("class") ?? ""} "${e.textContent.trim().slice(0, 12)}"`,
        rect: e.getBoundingClientRect(),
      }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0);
  }

  function overlapping(items: Named[]): string[] {
    const pairs: string[] = [];
    items.forEach((a, i) => {
      for (const b of items.slice(i + 1)) {
        const r = a.rect;
        const q = b.rect;
        if (
          r.left < q.right - 0.5 &&
          r.right > q.left + 0.5 &&
          r.top < q.bottom - 0.5 &&
          r.bottom > q.top + 0.5
        ) {
          pairs.push(`${a.name} × ${b.name}`);
        }
      }
    });
    return pairs;
  }

  const crowded = withDay(WEEK, 0, [
    { minute: 0, tenths: 180 },
    { minute: 300, tenths: 215 },
    { minute: 330, tenths: 210 },
    { minute: 360, tenths: 215 },
    { minute: 1200, tenths: 260 },
    { minute: 1410, tenths: 170 },
  ]);

  for (const width of [300, 360, 390, 440, 520, 620, 820, 1100, 1400]) {
    it(`nothing overlaps or overflows at ${String(width)} px`, async () => {
      const { card, root } = await mount({
        width,
        info: TWO_ROOMS,
        rooms: [
          {
            ...roomMessage("salon", 3, crowded),
            next: { at: "2027-01-04T05:00:00+00:00", tenths: 215 },
          },
          roomMessage("biuro", 1),
        ],
      });
      await vi.advanceTimersByTimeAsync(50);
      await settle(card);

      const svg = chart(root);
      expect(overlapping(boxes(svg.querySelectorAll("text.pl, text.now-t")))).toEqual([]);
      expect(overlapping(boxes(svg.querySelectorAll("text.ax")))).toEqual([]);
      for (const row of root.querySelectorAll(".prow")) {
        expect(overlapping(boxes(row.querySelectorAll("input, button, .sw")))).toEqual([]);
      }
      const cardBox = card.getBoundingClientRect();
      const overflowing = boxes(root.querySelectorAll(".card-in *"))
        .filter(({ rect }) => rect.right > cardBox.right + 0.5)
        .map(({ name }) => name);
      expect(overflowing).toEqual([]);
      expect(overlapping(boxes(root.querySelectorAll(".rbtn")))).toEqual([]);
    });
  }
});
