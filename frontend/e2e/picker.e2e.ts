import { expect, test } from "@playwright/test";

test("the card picker shows both cards in the user's language, with live previews", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto("/termoplan-e2e/picker?edit=1");
  await expect(page.locator("#ha-launch-screen")).toHaveCount(0, { timeout: 30_000 });
  await page
    .getByRole("button", { name: /Dodaj kartę|Add card/ })
    .first()
    .click();
  await page.getByRole("tab", { name: /Według karty|By card/ }).click();
  await page.getByPlaceholder(/Szukaj|Search/).fill("termoplan");

  const schedule = page.locator("hui-card-picker .card", {
    hasText: "Termoplan: harmonogram ogrzewania",
  });
  const overview = page.locator("hui-card-picker .card", {
    hasText: "Termoplan: przegląd ogrzewania",
  });
  await expect(schedule).toBeVisible();
  await expect(overview).toBeVisible();
  // The previews are the real cards, rendered on this instance's data.
  await expect(schedule.locator("termoplan-schedule-card")).toHaveCount(1);
  await expect(overview.locator("termoplan-overview-card")).toHaveCount(1);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "e2e/.out/card-picker.png" });
});
