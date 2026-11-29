import { expect, test, type Page } from "@playwright/test";

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("map").locator("canvas")).toBeVisible();
  await expect(page.getByTestId("result-count")).toContainText(/\d+ incidents?/, { timeout: 30_000 });
  // The desktop incident list starts collapsed; open it for tests that need feed items.
  if ((page.viewportSize()?.width ?? 0) >= 768 && (await page.getByTestId("feed-expand").isVisible())) {
    await page.getByTestId("feed-expand").click();
  }
}
const count = async (page: Page) => Number((await page.getByTestId("result-count").innerText()).match(/[\d,]+/)![0].replace(/,/g, ""));
const isMobile = (p: Page) => (p.viewportSize()?.width ?? 0) < 768;

test("data sources panel shows mode and every provider", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Map layers" }).click();
  await page.getByTestId("open-data-sources").click();
  const panel = page.getByTestId("provider-health");
  await expect(panel).toBeVisible();
  for (const id of ["usgs", "gdacs", "firms"]) await expect(panel.getByTestId(`provider-${id}`)).toBeVisible();
  await expect(panel.getByTestId("provider-usgs")).toContainText("Operational");
  // The mode label must match the environment: database when Supabase is configured, otherwise development.
  await expect(panel).toContainText(/Database mode|Development mode/);
});

test("FIRMS overlay toggles when configured, explains itself when not", async ({ page }, info) => {
  await ready(page);
  await page.getByRole("button", { name: "Map layers" }).click();
  const toggle = page.getByTestId("toggle-fires");
  await expect(toggle).toBeVisible();
  if (await toggle.isDisabled()) {
    await expect(page.getByTestId("fires-unavailable")).toContainText("FIRMS_MAP_KEY");
    return;
  }
  await toggle.check();
  await page.keyboard.press("Escape");
  if (!isMobile(page)) {
    await expect(page.getByTestId("fires-legend")).toContainText(/in view|unavailable/, { timeout: 40_000 });
    await expect(page.getByTestId("fires-legend")).toContainText("in view");
  }
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `shots/${info.project.name}-fires.png` });
});

test("history mode loads archive events and returns to live", async ({ page }, info) => {
  await ready(page);
  const live = await count(page);
  if (isMobile(page)) await page.getByRole("navigation", { name: "Primary mobile" }).getByRole("button", { name: "History" }).click();
  else await page.getByTestId("rail-history").click();
  await expect(page.getByTestId("history-panel")).toBeVisible();
  await page.getByTestId("history-submit").click();
  await expect(page.getByTestId("history-banner")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("history-banner")).toContainText(/\d+ events/);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `shots/${info.project.name}-history.png` });
  if (isMobile(page)) await page.getByRole("navigation", { name: "Primary mobile" }).getByRole("button", { name: "Feed" }).click();
  await page.getByTestId("feed-item").first().click();
  await expect(page.getByTestId("timeline-note")).toContainText("Archive result");
  await page.getByRole("button", { name: "Close incident details" }).click();
  await page.getByTestId("back-to-live").click({ force: true });
  await expect(page.getByTestId("history-banner")).toBeHidden();
  await expect.poll(() => count(page), { timeout: 15_000 }).toBeGreaterThan(Math.min(live, 1) - 1);
});

test("history form validates the date range", async ({ page }) => {
  test.skip(isMobile(page));
  await ready(page);
  await page.getByTestId("rail-history").click();
  await page.getByTestId("history-from").fill("2026-01-01");
  await page.getByTestId("history-to").fill("2026-03-01");
  await expect(page.getByTestId("history-panel").getByRole("alert")).toContainText("31 days or less");
  await expect(page.getByTestId("history-submit")).toBeDisabled();
});

test("incident timeline never invents history in development mode", async ({ page }) => {
  await ready(page);
  if (isMobile(page)) await page.getByRole("button", { name: "Feed" }).click();
  await page.getByTestId("feed-item").first().click();
  await expect(page.getByTestId("timeline-note")).toContainText(/development mode|No changes recorded/);
  await expect(page.getByTestId("timeline")).toHaveCount(0);
});

test("country/region filter narrows feed and adds a chip", async ({ page }) => {
  await ready(page);
  const total = await count(page);
  await page.getByTestId("filter-button").click();
  const select = page.getByTestId("area-select");
  const option = await select.locator("option").nth(1).getAttribute("value");
  await select.selectOption(option!);
  await expect.poll(() => count(page)).toBeLessThan(total);
  await expect(page.getByTestId("active-chips")).toContainText(option!);
});

test("desktop incident list can collapse and expand", async ({ page }) => {
  test.skip(isMobile(page));
  await ready(page);
  await expect(page.getByTestId("feed-item").first()).toBeVisible();
  await page.getByTestId("feed-collapse").click();
  await expect(page.getByTestId("feed-item").first()).toBeHidden();
  await expect(page.getByTestId("feed-expand")).toBeVisible();
  await page.getByTestId("feed-expand").click();
  await expect(page.getByTestId("feed-item").first()).toBeVisible();
});

test("desktop incident list starts collapsed by default", async ({ page }) => {
  test.skip(isMobile(page));
  await page.goto("/");
  await expect(page.getByTestId("result-count")).toContainText(/\d+ incidents?/, { timeout: 30_000 });
  await expect(page.getByTestId("feed-expand")).toBeVisible();
  await expect(page.getByTestId("feed-item").first()).toBeHidden();
});
