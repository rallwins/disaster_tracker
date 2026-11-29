import { expect, test, type Page } from "@playwright/test";

const isMobile = (p: Page) => (p.viewportSize()?.width ?? 0) < 768;

test("a severe incident within 1000 km raises a banner and announces once per device", async ({ page, context }) => {
  test.skip(isMobile(page));
  const now = new Date().toISOString();
  const severeNearTokyo = {
    id: "gdacs:test-alert-1", providerId: "gdacs", providerEventId: "test-alert-1",
    title: "Test flood near Tokyo", description: "", hazardType: "flood", severity: "high",
    severityBasis: "test", status: "active", statusBasis: "test", country: "Japan", locationName: "Tokyo",
    latitude: 35.9, longitude: 139.9, eventTimestamp: now, sourceUpdatedAt: now, ingestedAt: now,
    sourceUrl: "https://www.gdacs.org/", verificationStatus: "provider_reported", dataQuality: "ok",
  };
  await page.route("**/api/disasters*", (r) =>
    r.fulfill({ json: { events: [severeNearTokyo], meta: { total: 1, fetchedAt: now, mode: "live", providers: [] } } }),
  );
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 35.68, longitude: 139.69 });

  await page.goto("/");
  await expect(page.getByTestId("map").locator("canvas")).toBeVisible();
  await page.getByRole("button", { name: "Use my location" }).click();

  await expect(page.getByTestId("nearby-alert")).toContainText("1 severe incident");
  await expect(page.getByText("1 new severe incident")).toBeVisible();

  // Same device, reload: the banner comes back after locating, but the toast is not repeated.
  await page.reload();
  await expect(page.getByTestId("map").locator("canvas")).toBeVisible();
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByTestId("nearby-alert")).toContainText("1 severe incident");
  await expect(page.getByText(/new severe incident/)).toHaveCount(0);
});

test("moderate or distant incidents do not raise the alert", async ({ page, context }) => {
  test.skip(isMobile(page));
  const now = new Date().toISOString();
  const base = {
    providerId: "gdacs", description: "", hazardType: "flood", status: "active", statusBasis: "test",
    locationName: "Far away", eventTimestamp: now, sourceUpdatedAt: now, ingestedAt: now,
    sourceUrl: "https://www.gdacs.org/", verificationStatus: "provider_reported", dataQuality: "ok",
  };
  const events = [
    { ...base, id: "gdacs:mod", providerEventId: "mod", title: "Moderate near Tokyo", severity: "moderate", severityBasis: "t", latitude: 35.7, longitude: 139.7 },
    { ...base, id: "gdacs:far", providerEventId: "far", title: "High but far away", severity: "high", severityBasis: "t", latitude: -33.9, longitude: 151.2 },
  ];
  await page.route("**/api/disasters*", (r) => r.fulfill({ json: { events, meta: { total: 2, fetchedAt: now, mode: "live", providers: [] } } }));
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 35.68, longitude: 139.69 });
  await page.goto("/");
  await expect(page.getByTestId("map").locator("canvas")).toBeVisible();
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByTestId("nearby-alert")).toHaveCount(0);
  await expect(page.getByText(/new severe incident/)).toHaveCount(0);
});
