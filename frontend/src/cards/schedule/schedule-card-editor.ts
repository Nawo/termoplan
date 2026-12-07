/**
 * Visual editor of the schedule card. Home Assistant's `getConfigForm` receives no `hass`, so a
 * form could not list the integration's rooms; this element loads them and renders `ha-form`.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { state } from "lit/decorators.js";

import type { Info } from "../../data/api";
import type { HomeAssistant } from "../../data/hass";
import { stringsFor } from "../../i18n";
import { CARD_TYPE, SNAP_CHOICES, STEP_CHOICES } from "./config";

type Raw = Record<string, unknown>;

export class ScheduleCardEditor extends LitElement {
  @state() private config: Raw = {};
  @state() private info: Info | null = null;
  @state() private failed = false;
  #hass: HomeAssistant | undefined;
  #loading = false;

  set hass(hass: HomeAssistant) {
    this.#hass = hass;
    if (this.info === null && !this.#loading) {
      this.#loading = true;
      hass.connection
        .sendMessagePromise<Info>({ type: "termoplan/info" })
        .then((info) => {
          this.info = info;
        })
        .catch(() => {
          this.failed = true;
        });
    }
    this.requestUpdate();
  }

  setConfig(config: Raw): void {
    this.config = config;
  }

  protected override render(): TemplateResult | typeof nothing {
    const hass = this.#hass;
    if (hass === undefined) {
      return nothing;
    }
    const strings = stringsFor(hass.locale.language);
    if (this.failed) {
      return html`<p>${strings.errors.not_loaded}</p>`;
    }
    const options = (this.info?.rooms ?? []).map((room) => ({ value: room.key, label: room.name }));
    const schema = [
      { name: "title", selector: { text: {} } },
      { name: "rooms", selector: { select: { multiple: true, mode: "list", options } } },
      { name: "default_room", selector: { select: { mode: "dropdown", options } } },
      {
        type: "grid",
        name: "",
        schema: [
          {
            name: "snap_minutes",
            selector: { select: { mode: "dropdown", options: SNAP_CHOICES.map(String) } },
          },
          {
            name: "temp_step",
            selector: { select: { mode: "dropdown", options: STEP_CHOICES.map(String) } },
          },
        ],
      },
    ];
    const number = (value: unknown, fallback: number) =>
      String(typeof value === "number" ? value : fallback);
    const data = {
      ...this.config,
      snap_minutes: number(this.config["snap_minutes"], 5),
      temp_step: number(this.config["temp_step"], 0.5),
    };
    return html`<ha-form
      .hass=${hass}
      .data=${data}
      .schema=${schema}
      .computeLabel=${(item: { name: string }) => strings.config[item.name as keyof typeof strings.config]}
      @value-changed=${(event: CustomEvent<{ value: Raw }>) => {
        this.#changed(event.detail.value);
      }}
    ></ha-form>`;
  }

  #changed(value: Raw): void {
    const empty = (item: unknown) =>
      item === undefined || item === "" || (Array.isArray(item) && item.length === 0);
    const config: Raw = Object.fromEntries(
      Object.entries({
        ...value,
        type: `custom:${CARD_TYPE}`,
        snap_minutes: Number(value["snap_minutes"]),
        temp_step: Number(value["temp_step"]),
      }).filter(([, item]) => !empty(item)),
    );
    this.config = config;
    this.dispatchEvent(
      new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }),
    );
  }
}

if (!customElements.get(`${CARD_TYPE}-editor`)) {
  customElements.define(`${CARD_TYPE}-editor`, ScheduleCardEditor);
}
