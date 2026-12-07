import { defineConfig } from "@playwright/test";

import { HA_URL } from "./e2e/ha";

/** End-to-end tests against the local development Home Assistant (`make dev`). */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: HA_URL,
    storageState: "e2e/.auth/state.json",
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
    trace: "retain-on-failure",
  },
});
