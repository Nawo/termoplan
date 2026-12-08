/** Entries for Home Assistant's card picker. */

import { OVERVIEW_TYPE } from "./cards/overview/config";
import { CARD_TYPE } from "./cards/schedule/config";
import { stringsFor } from "./i18n";

export interface CustomCardEntry {
  readonly type: string;
  readonly name: string;
  readonly description: string;
  readonly preview: boolean;
  readonly documentationURL: string;
}

const DOCUMENTATION = "https://github.com/Nawo/termoplan";

/**
 * Adds both cards to ``entries`` once. Names and descriptions are read when the picker shows
 * them, because Home Assistant sets the user's language only after loading this module.
 * ``preview`` makes the picker render the card itself, on the user's data.
 */
export function registerCards(entries: CustomCardEntry[], language: () => string): void {
  const cards = [
    { type: CARD_TYPE, name: "schedule_name", description: "schedule_description" },
    { type: OVERVIEW_TYPE, name: "overview_name", description: "overview_description" },
  ] as const;
  for (const card of cards) {
    if (entries.some((entry) => entry.type === card.type)) {
      continue;
    }
    entries.push({
      type: card.type,
      preview: true,
      documentationURL: DOCUMENTATION,
      get name() {
        return stringsFor(language()).cards[card.name];
      },
      get description() {
        return stringsFor(language()).cards[card.description];
      },
    });
  }
}
