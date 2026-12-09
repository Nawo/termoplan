/** Registration with Home Assistant, the card API it calls, and the visual editors. */
import { afterEach, describe, expect, it, vi } from "vitest";

import "../harness/ha-stub";
import type { HassConnection, HomeAssistant } from "../../src/data/hass";
import { INFO } from "../data/fake-connection";

interface Form extends HTMLElement {
  data: Record<string, unknown>;
  schema: { name: string; schema?: { name: string }[] }[];
  computeLabel: (item: { name: string }) => string;
}

interface Editor extends HTMLElement {
  hass: HomeAssistant;
  setConfig(config: Record<string, unknown>): void;
  updateComplete: Promise<boolean>;
}

const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const element of mounted.splice(0)) {
    element.remove();
  }
});

function hass(send: () => Promise<unknown>): HomeAssistant {
  const connection = { sendMessagePromise: send } as unknown as HassConnection;
  return { connection, language: "pl", locale: { language: "pl", time_format: "24" }, states: {} };
}

async function editor(tag: string, info: Promise<unknown>, config: Record<string, unknown>) {
  const element = document.createElement(tag) as Editor;
  element.setConfig(config);
  document.body.append(element);
  mounted.push(element);
  await element.updateComplete;
  expect(element.shadowRoot?.childElementCount).toBe(0);
  const send = vi.fn(() => info);
  const home = hass(send);
  element.hass = home;
  element.hass = home;
  await info.catch(() => undefined);
  await element.updateComplete;
  const changes: Record<string, unknown>[] = [];
  element.addEventListener("config-changed", (event) => {
    changes.push((event as CustomEvent<{ config: Record<string, unknown> }>).detail.config);
  });
  return { element, send, changes, form: element.shadowRoot?.querySelector<Form>("ha-form") };
}

function change(form: Form | null | undefined, value: Record<string, unknown>): void {
  form?.dispatchEvent(new CustomEvent("value-changed", { detail: { value } }));
}

describe("registration", () => {
  it("registers both cards once, even when the bundle loads twice", async () => {
    document.documentElement.lang = "pl";
    await import("../../src/termoplan-cards");
    vi.resetModules();
    await import("../../src/termoplan-cards");

    expect(window.customCards?.map((card) => [card.type, card.name])).toEqual([
      ["termoplan-schedule-card", "Termoplan: harmonogram ogrzewania"],
      ["termoplan-overview-card", "Termoplan: przegląd ogrzewania"],
    ]);
    document.documentElement.lang = "";
    expect(window.customCards?.[0]?.name).toBe("Termoplan: heating schedule");
  });

  it.each([
    ["termoplan-schedule-card", 12],
    ["termoplan-overview-card", 10],
  ])("%s tells Home Assistant its stub, editor and size", async (tag, size) => {
    await import("../../src/termoplan-cards");
    const card = customElements.get(tag) as unknown as {
      getStubConfig(): unknown;
      getConfigElement(): HTMLElement;
      new (): { getCardSize(): number; getGridOptions(): unknown };
    };
    expect(card.getStubConfig()).toEqual({ type: `custom:${tag}` });
    expect(card.getConfigElement().tagName.toLowerCase()).toBe(`${tag}-editor`);
    const instance = new card();
    expect(instance.getCardSize()).toBe(size);
    expect(instance.getGridOptions()).toEqual({ columns: 12, min_columns: 6 });
  });
});

describe("define", () => {
  it("defines an element once and leaves an existing one alone", async () => {
    const { define } = await import("../../src/ui/define");
    class First extends HTMLElement {}
    class Second extends HTMLElement {}
    define("termoplan-test-element", First);
    define("termoplan-test-element", Second);
    expect(customElements.get("termoplan-test-element")).toBe(First);
  });
});

describe("schedule card editor", () => {
  it("offers the rooms and writes a clean configuration", async () => {
    await import("../../src/termoplan-cards");
    const { form, changes, send } = await editor(
      "termoplan-schedule-card-editor",
      Promise.resolve(INFO),
      { type: "custom:termoplan-schedule-card", snap_minutes: 10 },
    );

    // Set twice, asked once.
    expect(send).toHaveBeenCalledTimes(1);
    expect(form?.data).toMatchObject({ snap_minutes: "10", temp_step: "0.5" });
    expect(form?.computeLabel({ name: "default_room" })).toBe("Pomieszczenie pokazywane na start");
    change(form, {
      title: "",
      rooms: [],
      default_room: "salon",
      snap_minutes: "15",
      temp_step: "1",
    });
    expect(changes).toEqual([
      {
        type: "custom:termoplan-schedule-card",
        default_room: "salon",
        snap_minutes: 15,
        temp_step: 1,
      },
    ]);
  });

  it("explains when the integration is missing", async () => {
    await import("../../src/termoplan-cards");
    const { element } = await editor(
      "termoplan-schedule-card-editor",
      Promise.reject(new Error("unknown command")),
      { type: "custom:termoplan-schedule-card" },
    );
    expect(element.shadowRoot?.textContent).toContain(
      "Integracja Termoplan nie jest skonfigurowana",
    );
  });
});

describe("overview card editor", () => {
  it("offers the rooms and drops options of earlier versions", async () => {
    await import("../../src/termoplan-cards");
    const { form, changes } = await editor(
      "termoplan-overview-card-editor",
      Promise.resolve(INFO),
      { type: "custom:termoplan-overview-card", default_view: "rooms", title: "Dom" },
    );

    expect(form?.data).toEqual({
      show_stats: true,
      show_events: true,
      type: "custom:termoplan-overview-card",
      title: "Dom",
    });
    expect(form?.schema.map((item) => item.name)).toEqual(["title", "rooms", "chart_rooms", ""]);
    expect(form?.schema[3]?.schema?.map((item) => item.name)).toEqual([
      "show_stats",
      "show_events",
    ]);
    expect(form?.computeLabel({ name: "chart_rooms" })).toContain("na wykresie");
    change(form, { title: "Dom", rooms: [], chart_rooms: ["salon"] });
    expect(changes).toEqual([
      { type: "custom:termoplan-overview-card", title: "Dom", chart_rooms: ["salon"] },
    ]);
  });

  it("explains when the integration is missing", async () => {
    await import("../../src/termoplan-cards");
    const { element } = await editor(
      "termoplan-overview-card-editor",
      Promise.reject(new Error("unknown command")),
      { type: "custom:termoplan-overview-card" },
    );
    expect(element.shadowRoot?.textContent).toContain(
      "Integracja Termoplan nie jest skonfigurowana",
    );
  });
});
