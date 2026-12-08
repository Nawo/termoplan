/** Registering custom elements. */

/**
 * Defines an element unless it exists: Home Assistant may load the bundle twice (an old and a
 * new version after an update), and a second `customElements.define` would throw.
 */
export function define(tag: string, element: CustomElementConstructor): void {
  if (!customElements.get(tag)) {
    customElements.define(tag, element);
  }
}
