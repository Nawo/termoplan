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

test("the day shows measurements and statistics from the recorder", async ({ page }) => {
  await waitForMeasurement(ha, "salon");
  await openOverview(page);
  const card = page.locator("termoplan-overview-card");
  const chart = card.locator("termoplan-house-chart");
  await expect(card.locator(".stats tbody tr")).toHaveCount(3);
  // The measured line of the living room exists and is not empty.
  const measured = chart.locator("svg path.measured").first();
  await expect
    .poll(async () => (await measured.getAttribute("d"))?.length ?? 0)
    .toBeGreaterThan(10);

  // A tile hides its room from the chart and the numbers.
  const tile = card.locator(".tile", { hasText: "Łazienka" });
  await tile.click();
  await expect(tile).toHaveAttribute("aria-pressed", "false");
  await expect(card.locator(".stats tbody tr")).toHaveCount(2);
});
