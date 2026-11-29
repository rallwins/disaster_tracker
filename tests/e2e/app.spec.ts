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

test("loads live data with provenance and map", async ({ page }, info) => {
  await ready(page);
  expect(await count(page)).toBeGreaterThan(0);
  // Regression guard: map container must have real size (MapLibre forces position:relative)
  const box = await page.getByTestId("map").boundingBox();
  expect(box!.height).toBeGreaterThan(300);
  await expect(page.locator(".maplibregl-ctrl-zoom-in")).toBeVisible();
  await expect.poll(async () => page.evaluate(() => (document.querySelector(".maplibregl-canvas") as HTMLCanvasElement).clientHeight)).toBeGreaterThan(300);
  if (!isMobile(page)) await expect(page.getByTestId("legend")).toBeVisible();
  await page.waitForTimeout(2500); // let tiles/markers draw
  await page.screenshot({ path: `shots/${info.project.name}-map.png` });
});

test("severity + hazard filters update feed count and chips", async ({ page }) => {
  await ready(page);
  const total = await count(page);
  await page.getByTestId("filter-button").click();
  await page.getByTestId("hazard-earthquake").click();
  await page.getByTestId("severity-low").click();
  await expect(page.getByTestId("filter-count")).toHaveText("2");
  const filtered = await count(page);
  expect(filtered).toBeLessThanOrEqual(total);
  await expect(page.getByTestId("active-chips")).toContainText("Earthquake");
  await page.getByTestId("active-chips").getByRole("button", { name: "Clear all" }).click();
  await expect.poll(() => count(page)).toBe(total);
});

test("selecting a feed item opens details with provenance", async ({ page }, info) => {
  await ready(page);
  if (isMobile(page)) await page.getByRole("button", { name: "Feed" }).click();
  await page.getByTestId("feed-item").first().click();
  const panel = page.getByTestId("incident-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Source & provenance")).toBeVisible();
  await expect(panel.getByText("Occurred")).toBeVisible();
  await expect(panel.getByText("Ingested")).toBeVisible();
  await expect(panel.getByRole("link", { name: /Open source/ })).toHaveAttribute("href", /^https:\/\//);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `shots/${info.project.name}-incident.png` });
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("search filters incidents and offers place search", async ({ page }) => {
  await ready(page);
  const total = await count(page);
  await page.getByLabel("Search incidents or a place").fill("zzzz-no-such-place");
  await expect(page.getByTestId("search-count")).toContainText("0 matching");
  if (isMobile(page)) await page.getByRole("button", { name: "Feed" }).click();
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByLabel("Search incidents or a place").fill("");
  await expect.poll(() => count(page)).toBe(total);
});

test("API failure shows error state, never fake data", async ({ page }) => {
  await page.route("**/api/disasters*", (r) => r.abort());
  await page.goto("/");
  if (isMobile(page)) await page.getByRole("button", { name: "Feed" }).click();
  else if (await page.getByTestId("feed-expand").isVisible()) await page.getByTestId("feed-expand").click();
  await expect(page.getByText("Couldn’t load incidents")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("feed-item")).toHaveCount(0);
});

test("provider outage is surfaced", async ({ page }) => {
  await page.route("**/api/disasters*", (r) =>
    r.fulfill({ json: { events: [], meta: { total: 0, fetchedAt: new Date().toISOString(), mode: "live", providers: [{ providerId: "usgs", name: "USGS", homepage: "", hazards: ["earthquake"], kind: "incidents", configured: true, ok: false, error: "HTTP 503", eventCount: 0 }] } } }),
  );
  await page.goto("/");
  await expect(page.getByTestId("provider-error")).toContainText("unavailable");
});

test("mobile layout has bottom nav and bottom-sheet", async ({ page }) => {
  test.skip(!isMobile(page));
  await ready(page);
  await expect(page.getByRole("navigation", { name: "Primary mobile" })).toBeVisible();
  await page.getByRole("button", { name: "Feed" }).click();
  await page.getByTestId("feed-item").first().click();
  const box = await page.getByTestId("incident-panel").boundingBox();
  expect(box!.y).toBeGreaterThan((page.viewportSize()!.height) * 0.3);
});
