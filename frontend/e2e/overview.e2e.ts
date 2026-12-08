/** The overview card against the real integration and recorder in the dev Home Assistant. */
import { expect, type Page, test } from "@playwright/test";

import { DASHBOARD, HaSocket, resetRoom, waitForMeasurement } from "./ha";

let ha: HaSocket;

test.beforeAll(async () => {
  ha = await HaSocket.open();
});

test.afterAll(() => {
  ha.close();
});

async function openOverview(page: Page): Promise<string[]> {
  const historyRequests: string[] = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", (frame) => {
      const text = String(frame.payload);
      if (text.includes('"termoplan/history"')) {
        historyRequests.push(text);
      }
    });
  });
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto(`/${DASHBOARD}/overview`);
  await expect(page.locator("#ha-launch-screen")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("termoplan-house-chart")).toBeVisible({ timeout: 15_000 });
  return historyRequests;
}

test("a plan change updates the tile and reloads the history at once", async ({ page }) => {
  await resetRoom(ha, "salon", [[0, 190]]);
  const requests = await openOverview(page);
  const tile = page.locator("termoplan-overview-card .tile", { hasText: "Salon" });
  await expect(tile.locator(".m")).toHaveText("cel 19,0°");
  const before = requests.length;

  await resetRoom(ha, "salon", [[0, 215]]);

  await expect(tile.locator(".m")).toHaveText("cel 21,5°");
  await expect.poll(() => requests.length).toBeGreaterThan(before);
});

test("a room's history shows measurements and statistics from the recorder", async ({ page }) => {
  await waitForMeasurement(ha, "salon");
  await openOverview(page);
  const card = page.locator("termoplan-overview-card");
  await card.locator(".tile", { hasText: "Salon" }).click();

  const chart = card.locator("termoplan-room-chart");
  await expect(chart).toBeVisible();
  await expect(card.locator(".stat")).toHaveCount(4);
  // The measured line (room colour) exists and is not empty.
  const measured = chart.locator("svg path").nth(2);
  await expect
    .poll(async () => (await measured.getAttribute("d"))?.length ?? 0)
    .toBeGreaterThan(10);
  await card.getByRole("button", { name: "7 dni" }).click();
  await expect(card.getByRole("button", { name: "7 dni" })).toHaveAttribute("aria-pressed", "true");
});
