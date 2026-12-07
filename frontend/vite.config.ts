import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vite";

const outDir = fileURLToPath(new URL("../custom_components/termoplan/frontend", import.meta.url));

// One ES module bundle with Lit inside. The file name carries a content hash so it can be
// served with an immutable cache; the integration finds the current name in manifest.json.
export default defineConfig(({ mode }) => ({
  build: {
    outDir,
    emptyOutDir: true,
    target: "es2022",
    manifest: true,
    sourcemap: mode === "development",
    minify: mode !== "development",
    rolldownOptions: {
      input: {
        "termoplan-cards": fileURLToPath(new URL("src/termoplan-cards.ts", import.meta.url)),
      },
      preserveEntrySignatures: "strict",
      output: {
        format: "es",
        entryFileNames: "[name].[hash].js",
      },
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "test/**/*.test.ts"],
          exclude: ["test/**/*.browser.test.ts", "test/**/*.visual.test.ts"],
        },
      },
      {
        // Components run in a real Chromium: layout, SVG geometry, pointer and keyboard events.
        extends: true,
        test: {
          name: "browser",
          include: ["test/**/*.browser.test.ts"],
          browser: {
            enabled: true,
            headless: true,
            // en-US is the widest case for native time inputs ("06:00 AM"); fixing the locale
            // also makes results independent of the machine.
            provider: playwright({
              contextOptions: { locale: "en-US", timezoneId: "Europe/Warsaw" },
            }),
            instances: [{ browser: "chromium" }],
          },
        },
      },
      {
        // Pixel baselines; run in the Playwright Docker image only (`make visual`), like CI.
        extends: true,
        test: {
          name: "visual",
          include: ["test/**/*.visual.test.ts"],
          browser: {
            enabled: true,
            headless: true,
            // Headless Chromium formats native time inputs in en-US whatever the locale; the
            // baselines are about layout. The e2e tests show the real Polish browser.
            provider: playwright({
              contextOptions: { locale: "pl-PL", timezoneId: "Europe/Warsaw" },
            }),
            instances: [{ browser: "chromium" }],
            viewport: { width: 1366, height: 1800 },
          },
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["src/core/**/*.ts", "src/data/**/*.ts", "src/i18n/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      // Logic without a DOM is held to full branch coverage, like the Python model.
      thresholds: { 100: true },
    },
  },
}));
