import "./cards/overview/overview-card";
import "./cards/overview/overview-card-editor";
import "./cards/schedule/schedule-card";
import "./cards/schedule/schedule-card-editor";
import { type CustomCardEntry, registerCards } from "./register";
import { CARDS_VERSION } from "./version";

declare global {
  interface Window {
    customCards?: CustomCardEntry[];
  }
}

window.customCards ??= [];
registerCards(window.customCards, () => document.documentElement.lang || "en");

// The banner in the browser console confirms which bundle a browser actually loaded.
console.info(`%c TERMOPLAN %c ${CARDS_VERSION} `, "color:#fff;background:#c4501f", "");
