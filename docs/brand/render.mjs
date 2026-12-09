// Renders docs/brand/*.svg to the PNG files Home Assistant reads from the integration's brand/.
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const root = process.argv[2];
const require = createRequire(`${root}/frontend/package.json`);
const { chromium } = require("playwright");
const out = `${root}/custom_components/termoplan/brand`;
mkdirSync(out, { recursive: true });
const jobs = [
  ["icon.svg", "icon", 256],
  ["logo.svg", "logo", 128],
  ["dark_logo.svg", "dark_logo", 128],
];
const browser = await chromium.launch();
for (const [svg, name, height] of jobs) {
  for (const scale of [1, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: scale });
    const source = readFileSync(`${root}/docs/brand/${svg}`, "utf8");
    await page.setContent(`<html><body style="margin:0;background:transparent">${source}</body></html>`);
    // Fit a logo's width to the drawing (the wordmark's width depends on the font); the icon keeps
    // its square. getBBox leaves out strokes, so half a line's width (13) is added on each side.
    await page.evaluate(([h, square]) => {
      const el = document.querySelector("svg");
      const box = el.getBBox();
      const pad = 13;
      const x = square ? 0 : Math.floor(box.x) - pad;
      const w = square ? 256 : Math.ceil(box.x + box.width) + pad - x;
      const y = 0, vh = 256;
      el.setAttribute("viewBox", `${x} ${y} ${w} ${vh}`);
      el.setAttribute("height", String(h));
      el.setAttribute("width", String(Math.round((w * h) / vh)));
      el.style.display = "block";
    }, [height, name === "icon"]);
    const file = `${out}/${name}${scale === 2 ? "@2x" : ""}.png`;
    await page.locator("svg").screenshot({ path: file, omitBackground: true });
    console.log(file);
    await page.close();
  }
}
await browser.close();
