/** Following an element's width for charts that draw in SVG units. */

/**
 * Calls `apply` with the element's rounded width when it changes and is not zero (hidden).
 * The width is applied in the next frame, which keeps the resize from re-triggering the
 * observer within the same frame ("ResizeObserver loop" errors, which Home Assistant logs).
 */
export function watchWidth(
  element: Element,
  current: () => number,
  apply: (width: number) => void,
): ResizeObserver {
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const width = Math.round(entry.contentRect.width);
      if (width > 0 && width !== current()) {
        requestAnimationFrame(() => {
          apply(width);
        });
      }
    }
  });
  observer.observe(element);
  return observer;
}
