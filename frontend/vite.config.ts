import { fileURLToPath } from "node:url";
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
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/core/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      // The pure core mirrors the Python model, which is held to full branch coverage too.
      thresholds: { 100: true },
    },
  },
}));
