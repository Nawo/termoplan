/** The schedule editor against the real integration in the dev Home Assistant. */
import { expect, type Page, test } from "@playwright/test";

import { DASHBOARD, HaSocket, resetRoom, roomSchedule } from "./ha";

const PLAN: [number, number][] = [
  [0, 180],
  [360, 210],
  [1320, 180],
];

const KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const NAMES = ["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota", "niedziela"];
/** Today's weekday (0 = Monday) in the server's time zone: the editor opens on today. */
function today(): number {
  const name = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "Europe/Warsaw",
  }).format(new Date());
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(name);
}

let ha: HaSocket;

test.beforeAll(async () => {
  ha = await HaSocket.open();
});

test.afterAll(() => {
  ha.close();
});

test.beforeEach(async () => {
  await resetRoom(ha, "salon", PLAN);
  // Saves by the same user within two minutes replace the last revision; that is fine here.
});

async function openEditor(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto(`/${DASHBOARD}/editor`);
  await expect(page.locator("#ha-launch-screen")).toHaveCount(0, { timeout: 30_000 });
  await page.locator("termoplan-schedule-card .rbtn", { hasText: "Salon" }).click();
  await expect(page.locator("termoplan-schedule-card .prow")).toHaveCount(3);
}

async function waitForSaved(page: Page): Promise<void> {
  await expect(page.locator("termoplan-schedule-card .save")).toHaveText("Zapisano", {
    timeout: 10_000,
  });
}

test("dragging a point with the mouse saves the plan", async ({ page }) => {
  await openEditor(page);
  const point = page.locator("termoplan-day-chart .pt").nth(1).locator("circle.dot");
  const box = await point.boundingBox();
  if (box === null) {
    throw new Error("point not visible");
  }
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const width = (await page.locator("termoplan-day-chart svg").boundingBox())?.width ?? 0;

  await page.mouse.move(x, y);
  await page.mouse.down();
  // Two hours to the right in several steps, like a real drag.
  const dx = (120 / 1440) * (width - 52);
  for (let step = 1; step <= 5; step += 1) {
    await page.mouse.move(x + (dx * step) / 5, y);
  }
  await page.mouse.up();
  await waitForSaved(page);

  const saved = await roomSchedule(ha, "salon");
  const day = today();
  expect(saved?.week[KEYS[day] ?? ""]?.[1]).toEqual({ minute: 480, tenths: 210 });
  expect(saved?.week[KEYS[(day + 1) % 7] ?? ""]).toEqual(
    PLAN.map(([minute, tenths]) => ({ minute, tenths })),
  );
});

test("two browsers changing the same day get a conflict, not a silent overwrite", async ({
  browser,
}) => {
  // New pages do not inherit the project's options; give them the same language and zone.
  const options = {
    storageState: "e2e/.auth/state.json",
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
  };
  const first = await browser.newPage(options);
  const second = await browser.newPage(options);
  await openEditor(first);
  await openEditor(second);
  const raise = (page: Page) =>
    page.locator("termoplan-schedule-card .prow").nth(1).locator(".ib").nth(1);
  const lower = (page: Page) =>
    page.locator("termoplan-schedule-card .prow").nth(1).locator(".ib").nth(0);

  await raise(first).click();
  await lower(second).click();
  await waitForSaved(first);

  const notice = second.locator("termoplan-schedule-card .notice.warn[role=alert]");
  await expect(notice).toContainText(NAMES[today()] ?? "");
  await notice.getByRole("button", { name: "Zostaw moją" }).click();
  await waitForSaved(second);

  expect((await roomSchedule(ha, "salon"))?.week[KEYS[today()] ?? ""]?.[1]).toEqual({
    minute: 360,
    tenths: 205,
  });
  await expect(
    first.locator("termoplan-schedule-card .prow").nth(1).locator("input[inputmode=decimal]"),
  ).toHaveValue("20,5");
  await first.close();
  await second.close();
});
