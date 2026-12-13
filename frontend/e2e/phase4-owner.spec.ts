import { test, expect } from "@playwright/test";
import { loginAsOwner, ownerCredentials } from "./helpers";

/**
 * Phase 4 owner-panel browser checks (synthetic fixture account only):
 * dashboard renders real API stats; tables page displays the QR code and
 * its Download action produces the PNG download.
 *
 * Requires: backend on :3101, frontend dev server (E2E_BASE_URL),
 * TEST_API_URL=http://localhost:3101/api, and E2E_OWNER_EMAIL /
 * E2E_OWNER_PASSWORD for a synthetic owner with a table (number 7).
 */
test.describe("Phase 4 owner panel (browser)", () => {
  test("dashboard renders live statistics section", async ({ page }) => {
    const creds = ownerCredentials();
    test.skip(!creds, "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD are not configured");

    await loginAsOwner(page);
    await page.goto("/restaurant/dashboard");

    await expect(
      page.getByRole("heading", { name: /welcome back/i }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Restaurant statistics", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Total Orders (Today)")).toBeVisible();
    await expect(page.getByText("Today's Sales")).toBeVisible();
  });

  test("tables page displays QR code and downloads its PNG", async ({ page }) => {
    const creds = ownerCredentials();
    test.skip(!creds, "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD are not configured");

    await loginAsOwner(page);
    await page.goto("/restaurant/tables");

    const qrImg = page.getByAltText("QR code for table 7");
    await expect(qrImg).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /download/i }).first().click(),
    ]);
    expect(download.suggestedFilename()).toBe("tabletap-table-7-qr.png");
  });
});
