import { expect, test } from "@playwright/test";

import { DASHBOARD } from "./ha";

for (const width of [1366, 820, 390]) {
  test(`schedule card at ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1400 });
    await page.goto(`/${DASHBOARD}/editor`);
    const card = page.locator("termoplan-schedule-card");
    await expect(card.locator(".status")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#ha-launch-screen")).toHaveCount(0);
    await page.screenshot({ path: `e2e/.out/look-${String(width)}.png`, fullPage: true });
  });
}

for (const width of [1366, 390]) {
  for (const tab of ["house", "rooms"] as const) {
    test(`overview card ${tab} at ${String(width)} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1400 });
      await page.goto(`/${DASHBOARD}/overview`);
      const card = page.locator("termoplan-overview-card");
      await expect(page.locator("#ha-launch-screen")).toHaveCount(0, { timeout: 30_000 });
      if (tab === "rooms") {
        await card.getByRole("tab", { name: "Pomieszczenia" }).click();
        await expect(card.locator("termoplan-room-chart")).toBeVisible({ timeout: 15_000 });
      } else {
        await expect(card.locator("termoplan-house-chart")).toBeVisible({ timeout: 15_000 });
      }
      await page.screenshot({
        path: `e2e/.out/overview-${tab}-${String(width)}.png`,
        fullPage: true,
      });
    });
  }
}
