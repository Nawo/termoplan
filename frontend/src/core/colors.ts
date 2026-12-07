/**
 * Colours as CSS values. Room colours use Home Assistant's named theme colours, so they follow
 * the theme; temperatures blend three custom properties the cards define for light and dark.
 */

/** Names accepted in the YAML `color:` option (mirrors `COLOR_NAMES` in the integration). */
export const COLOR_NAMES = [
  "red",
  "pink",
  "purple",
  "indigo",
  "blue",
  "cyan",
  "teal",
  "green",
  "lime",
  "amber",
  "orange",
  "brown",
  "grey",
] as const;

/** Colours for rooms without one, in an order that keeps neighbours distinct. */
const AUTOMATIC = [
  "blue",
  "purple",
  "teal",
  "pink",
  "amber",
  "cyan",
  "indigo",
  "green",
  "orange",
  "brown",
] as const;

const HEX = /^#[0-9a-f]{6}$/i;

/** The CSS colour of a room: its configured colour, or one picked by its position. */
export function roomColor(color: string | null, index: number): string {
  if (color !== null && HEX.test(color)) {
    return color;
  }
  if (color !== null && (COLOR_NAMES as readonly string[]).includes(color)) {
    return `var(--${color}-color)`;
  }
  // The modulo keeps the index inside the list, so the element always exists.
  // eslint-disable-next-line @typescript-eslint/non-nullable-type-assertion-style
  const name = AUTOMATIC[index % AUTOMATIC.length] as (typeof AUTOMATIC)[number];
  return `var(--${name}-color)`;
}

/** Below this the colour is fully "cold", above `WARM` fully "warm" (tenths). */
const COLD = 150;
const WARM = 235;

/** A colour for a temperature on the cold–neutral–warm scale. */
export function temperatureColor(tenths: number): string {
  const t = Math.min(1, Math.max(0, (tenths - COLD) / (WARM - COLD)));
  if (t < 0.5) {
    return mix("--tp-cold", "--tp-mid", t / 0.5);
  }
  return mix("--tp-mid", "--tp-warm", (t - 0.5) / 0.5);
}

function mix(from: string, to: string, share: number): string {
  const percent = Math.round(share * 100);
  return `color-mix(in oklab, var(${to}) ${String(percent)}%, var(${from}))`;
}
