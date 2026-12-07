import "./cards/schedule/schedule-card";
import "./cards/schedule/schedule-card-editor";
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
if (!window.customCards.some((card) => card.type === CARD_TYPE)) {
  window.customCards.push({
    type: CARD_TYPE,
    name: strings.cards.schedule_name,
    description: strings.cards.schedule_description,
    preview: false,
    documentationURL: "https://github.com/Nawo/termoplan",
  });
}

// The banner in the browser console confirms which bundle a browser actually loaded.
console.info(`%c TERMOPLAN %c ${CARDS_VERSION} `, "color:#fff;background:#c4501f", "");
