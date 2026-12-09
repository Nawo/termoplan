/** Version of the card bundle; kept equal to the integration version by a CI check. */
export const CARDS_VERSION = "0.2.0b4";

/**
 * Version of the WebSocket contract between the cards and the integration. Bump it on any
 * incompatible change; the cards then ask the user to restart Home Assistant instead of
 * talking to an older backend.
 */
export const API_VERSION = 1;
