/** Visual editor of the overview card; loads the rooms from the integration (see the schedule editor). */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { state } from "lit/decorators.js";

import type { Info } from "../../data/api";
import type { HomeAssistant } from "../../data/hass";
import { stringsFor } from "../../i18n";
import { OVERVIEW_TYPE } from "./config";
import { define } from "../../ui/define";

type Raw = Record<string, unknown>;

const OBSOLETE = new Set(["default_view", "history_range", "house_chart"]);

export class OverviewCardEditor extends LitElement {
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
    const rooms = (this.info?.rooms ?? []).map((room) => ({ value: room.key, label: room.name }));
    const pick = { select: { multiple: true, mode: "list", options: rooms } };
    const schema = [
      { name: "title", selector: { text: {} } },
      { name: "rooms", selector: pick },
      { name: "chart_rooms", selector: pick },
      {
        type: "grid",
        name: "",
        schema: [
          { name: "show_stats", selector: { boolean: {} } },
          { name: "show_events", selector: { boolean: {} } },
        ],
      },
    ];
    // Options of earlier versions are dropped when the card is saved from this editor.
    const data = Object.fromEntries(
      Object.entries(this.config).filter(([key]) => !OBSOLETE.has(key)),
    );
    return html`<ha-form
      .hass=${hass}
      .data=${{ show_stats: true, show_events: true, ...data }}
      .schema=${schema}
      .computeLabel=${(item: {
        name: "title" | "rooms" | "chart_rooms" | "show_stats" | "show_events";
      }) => strings.config[item.name]}
      @value-changed=${(event: CustomEvent<{ value: Raw }>) => {
        this.#changed(event.detail.value);
      }}
    ></ha-form>`;
  }

  #changed(value: Raw): void {
    const empty = (item: unknown) =>
      item === undefined || item === "" || (Array.isArray(item) && item.length === 0);
    const config: Raw = Object.fromEntries(
      Object.entries({ ...value, type: `custom:${OVERVIEW_TYPE}` }).filter(
        ([, item]) => !empty(item),
      ),
    );
    this.config = config;
    this.dispatchEvent(
      new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }),
    );
  }
}

define(`${OVERVIEW_TYPE}-editor`, OverviewCardEditor);
