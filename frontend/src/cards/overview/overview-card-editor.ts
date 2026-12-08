/** Visual editor of the overview card; loads the rooms from the integration (see the schedule editor). */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { state } from "lit/decorators.js";

import type { Info } from "../../data/api";
import type { HomeAssistant } from "../../data/hass";
import { stringsFor } from "../../i18n";
import { OVERVIEW_TYPE, RANGES } from "./config";

type Raw = Record<string, unknown>;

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
    const o = strings.overview;
    const rooms = (this.info?.rooms ?? []).map((room) => ({ value: room.key, label: room.name }));
    const schema = [
      { name: "title", selector: { text: {} } },
      { name: "rooms", selector: { select: { multiple: true, mode: "list", options: rooms } } },
      {
        type: "grid",
        name: "",
        schema: [
          {
            name: "default_view",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "house", label: o.tab_house },
                  { value: "rooms", label: o.tab_rooms },
                ],
              },
            },
          },
          {
            name: "house_chart",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "lines", label: o.lines },
                  { value: "heatmap", label: o.heatmap },
                ],
              },
            },
          },
          {
            name: "history_range",
            selector: {
              select: {
                mode: "dropdown",
                options: RANGES.map((r) => ({ value: r, label: o.ranges[r] })),
              },
            },
          },
        ],
      },
    ];
    return html`<ha-form
      .hass=${hass}
      .data=${{ default_view: "house", house_chart: "lines", history_range: "24h", ...this.config }}
      .schema=${schema}
      .computeLabel=${(item: { name: string }) =>
        item.name === "title"
          ? strings.config.title
          : item.name === "rooms"
            ? strings.config.rooms
            : strings.config[item.name as "default_view"]}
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

if (!customElements.get(`${OVERVIEW_TYPE}-editor`)) {
  customElements.define(`${OVERVIEW_TYPE}-editor`, OverviewCardEditor);
}
