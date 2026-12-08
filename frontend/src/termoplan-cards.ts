import "./cards/overview/overview-card";
import "./cards/overview/overview-card-editor";
import "./cards/schedule/schedule-card";
import "./cards/schedule/schedule-card-editor";
import { OVERVIEW_TYPE } from "./cards/overview/config";
import { CARD_TYPE } from "./cards/schedule/config";
import { stringsFor } from "./i18n";
import { CARDS_VERSION } from "./version";

interface CustomCardEntry {
  type: string;
  name: string;
  description: string;
  preview: boolean;
  documentationURL: string;
}

declare global {
  interface Window {
    customCards?: CustomCardEntry[];
  }
}

// Home Assistant sets <html lang> to the user's language before loading extra modules.
const strings = stringsFor(document.documentElement.lang || "en");
window.customCards ??= [];
const cards: [string, string, string][] = [
  [CARD_TYPE, strings.cards.schedule_name, strings.cards.schedule_description],
  [OVERVIEW_TYPE, strings.cards.overview_name, strings.cards.overview_description],
];
for (const [type, name, description] of cards) {
  if (!window.customCards.some((card) => card.type === type)) {
    window.customCards.push({
      type,
      name,
      description,
      preview: false,
      documentationURL: "https://github.com/Nawo/termoplan",
    });
  }
}

// The banner in the browser console confirms which bundle a browser actually loaded.
console.info(`%c TERMOPLAN %c ${CARDS_VERSION} `, "color:#fff;background:#c4501f", "");
