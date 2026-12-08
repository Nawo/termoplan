/** Termoplan's options in Home Assistant's own UI (translations, selectors). */
import { expect, test } from "@playwright/test";

test("the options menu and the room form", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto("/config/integrations/integration/termoplan");
  await expect(page.locator("#ha-launch-screen")).toHaveCount(0, { timeout: 30_000 });
  await page
    .getByRole("button", { name: /Konfiguruj|Configure/ })
    .first()
    .click();

  // Home Assistant's flow dialog has no dialog role; scope to its element.
  const dialog = page.locator("dialog-data-entry-flow");
  await expect(dialog.getByRole("button", { name: "Edytuj pomieszczenie" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Wykryj nowe z obszarów" })).toBeVisible();
  await page.waitForTimeout(400); // the opening animation
  await page.screenshot({ path: "e2e/.out/options-menu.png" });

  await dialog.getByRole("button", { name: "Edytuj pomieszczenie" }).click();
  await page.getByRole("radio", { name: /^Salon/ }).check();
  await page.getByRole("button", { name: /Zatwierdź|Submit/ }).click();
  await expect(page.getByText("Termostaty").first()).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: "e2e/.out/options-room.png" });
});
