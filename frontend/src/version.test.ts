import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CARDS_VERSION } from "./version";

const manifest = JSON.parse(
  readFileSync(new URL("../../custom_components/termoplan/manifest.json", import.meta.url), "utf8"),
) as { version: string };

describe("CARDS_VERSION", () => {
  it("matches the integration version", () => {
    expect(CARDS_VERSION).toBe(manifest.version);
  });
});
