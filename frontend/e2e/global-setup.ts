/** Prepare the dev Home Assistant: a test dashboard with the cards, and a logged-in browser state. */
import { writeFileSync } from "node:fs";

import { accessToken, AUTH, DASHBOARD, HA_URL, HaSocket } from "./ha";

export const STORAGE_STATE = new URL("./.auth/state.json", import.meta.url);

export default async function globalSetup(): Promise<void> {
  const ha = await HaSocket.open();
  const dashboards = await ha.call<{ url_path: string }[]>({ type: "lovelace/dashboards/list" });
  if (!dashboards.some((d) => d.url_path === DASHBOARD)) {
    await ha.call({
      type: "lovelace/dashboards/create",
      url_path: DASHBOARD,
      title: "Termoplan e2e",
      mode: "storage",
      show_in_sidebar: false,
      require_admin: false,
    });
  }
  await ha.call({
    type: "lovelace/config/save",
    url_path: DASHBOARD,
    config: {
      views: [
        {
          title: "Edytor",
          path: "editor",
          type: "panel",
          cards: [{ type: "custom:termoplan-schedule-card" }],
        },
        {
          title: "Przegląd",
          path: "overview",
          type: "panel",
          cards: [{ type: "custom:termoplan-overview-card" }],
        },
        // Empty, for adding cards through Home Assistant's card picker.
        { title: "Karty", path: "picker", cards: [] },
      ],
    },
  });
  ha.close();

  // The frontend reads its tokens from localStorage, as after "keep me logged in".
  const tokens = await accessToken();
  const hassTokens = {
    ...tokens,
    token_type: "Bearer",
    hassUrl: HA_URL,
    clientId: AUTH.client_id,
    refresh_token: AUTH.refresh_token,
    expires: Date.now() + tokens.expires_in * 1000,
  };
  const { mkdirSync } = await import("node:fs");
  mkdirSync(new URL("./.auth/", import.meta.url), { recursive: true });
  writeFileSync(
    STORAGE_STATE,
    JSON.stringify({
      cookies: [],
      origins: [
        {
          origin: new URL(HA_URL).origin,
          localStorage: [
            { name: "hassTokens", value: JSON.stringify(hassTokens) },
            { name: "selectedLanguage", value: JSON.stringify("pl") },
          ],
        },
      ],
    }),
  );
}
