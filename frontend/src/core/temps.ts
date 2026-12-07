/** Temperatures as integer tenths of a degree Celsius (spec/schedule.md). */

/** Convert a temperature to tenths, rounding half up. Throws `RangeError` for NaN or infinity. */
export function toTenths(celsius: number): number {
  if (!Number.isFinite(celsius)) {
    throw new RangeError(`temperature must be finite, got ${String(celsius)}`);
  }
  return Math.floor(celsius * 10 + 0.5);
}

/** Convert tenths back to degrees Celsius. */
export function fromTenths(tenths: number): number {
  return tenths / 10;
}
