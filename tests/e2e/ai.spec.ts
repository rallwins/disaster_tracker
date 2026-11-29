import { expect, test, type Page } from "@playwright/test";

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("map").locator("canvas")).toBeVisible();
  await expect(page.getByTestId("result-count")).toContainText(/\d+ incidents?/, { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) >= 768 && (await page.getByTestId("feed-expand").isVisible())) {
    await page.getByTestId("feed-expand").click();
  }
}
const isMobile = (p: Page) => (p.viewportSize()?.width ?? 0) < 768;

test("AI filter box applies the filters the server returns, through the normal filter UI", async ({ page }) => {
  await page.route("**/api/ai/search*", (r) =>
    r.fulfill({
      json: { query: "fires", model: "meta-llama/Llama-3.3-70B-Instruct", filters: { hazards: ["wildfire"], severities: [], providers: [], status: "all", window: "all" } },
    }),
  );
  await ready(page);
  await page.getByTestId("filter-button").click();
  await page.getByTestId("ai-ask-input").fill("fires");
  await page.getByTestId("ai-ask-submit").click();
  await expect(page.getByTestId("ai-ask-note")).toContainText("Filters applied");
  await expect(page.getByTestId("active-chips")).toContainText("Wildfire");
});

test("AI filter box explains a not-configured server instead of failing silently", async ({ page }) => {
  await page.route("**/api/ai/search*", (r) => r.fulfill({ status: 503, json: { error: "AI features are not configured on this server" } }));
  await ready(page);
  await page.getByTestId("filter-button").click();
  await page.getByTestId("ai-ask-input").fill("anything");
  await page.getByTestId("ai-ask-submit").click();
  await expect(page.getByTestId("ai-ask-note")).toContainText("not configured");
});

test("incident AI brief is labelled as AI-generated and states its limits", async ({ page }) => {
  test.skip(isMobile(page));
  await page.route("**/api/ai/brief/*", (r) =>
    r.fulfill({
      json: {
        brief: { summary: "A magnitude 5.1 quake was recorded.", impact: "Impact is not reported by the source.", preparedness: ["Follow local authorities."], limitations: "No damage data in the record." },
        cached: false, model: "meta-llama/Llama-3.3-70B-Instruct", mode: "live",
      },
    }),
  );
  await ready(page);
  await page.getByTestId("feed-item").first().click();
  await page.getByTestId("ai-brief-generate").click();
  const body = page.getByTestId("ai-brief-body");
  await expect(body).toContainText("A magnitude 5.1 quake was recorded.");
  await expect(body).toContainText("AI-generated from provider data");
  await expect(body).toContainText("Follow local authorities.");
  await expect(body).toContainText("No damage data in the record.");
});

test("brief failure shows an error and never shows invented text", async ({ page }) => {
  test.skip(isMobile(page));
  await page.route("**/api/ai/brief/*", (r) => r.fulfill({ status: 503, json: { error: "AI features are not configured on this server" } }));
  await ready(page);
  await page.getByTestId("feed-item").first().click();
  await page.getByTestId("ai-brief-generate").click();
  await expect(page.getByTestId("ai-brief-error")).toContainText("not configured");
  await expect(page.getByTestId("ai-brief-body")).toHaveCount(0);
});

test("AI endpoints reject missing or invalid input before any model call", async ({ request }) => {
  const search = await request.get("/api/ai/search");
  expect([400, 503]).toContain(search.status());
  const brief = await request.get("/api/ai/brief/not-a-valid-id");
  expect([400, 503]).toContain(brief.status());
});
