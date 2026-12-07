import { CARDS_VERSION } from "./version";

// The cards are registered here in later milestones. Home Assistant shows this banner in the
// browser console, which helps confirm which bundle a browser actually loaded.
console.info(`%c TERMOPLAN %c ${CARDS_VERSION} `, "color:#fff;background:#c4501f", "");
