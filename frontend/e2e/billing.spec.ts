import { test, expect } from "@playwright/test";
import { loginAsOwner, ownerCredentials } from "./helpers";

test.describe("Billing page", () => {
  test("authenticated owner can open the billing page", async ({ page }) => {
    const creds = ownerCredentials();
    test.skip(
      !creds,
      "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD are not configured",
    );

    await loginAsOwner(page);
    await page.goto("/restaurant/billing");
    await expect(page).toHaveURL(/.*\/restaurant\/billing/);
    await expect(page.getByRole("heading", { name: /billing/i })).toBeVisible();
  });

  test("displays current subscription information", async ({ page }) => {
    const creds = ownerCredentials();
    test.skip(
      !creds,
      "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD are not configured",
    );

    await loginAsOwner(page);
    await page.goto("/restaurant/billing");

    // Wait for the subscription data to load from the backend.
    await expect(page.getByText(/current plan/i)).toBeVisible();

    // The current plan name should appear (FREE / BASIC / PRO).
    await expect(page.getByText(/FREE|BASIC|PRO/)).toBeVisible();

    // The price should be shown in INR format.
    await expect(page.locator(/₹/)).toBeVisible();

    // Status label should be one of the known states.
    await expect(
      page.getByText(/trialing|active|expired|cancelled/i),
    ).toBeVisible();

    // Start date should be displayed.
    await expect(page.getByText(/started:/i)).toBeVisible();

    // Next billing / endsAt date should be displayed.
    await expect(page.getByText(/next billing:/i)).toBeVisible();
  });

  test("explains that paid plan activation requires manual verification", async ({
    page,
  }) => {
    const creds = ownerCredentials();
    test.skip(
      !creds,
      "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD are not configured",
    );

    await loginAsOwner(page);
    await page.goto("/restaurant/billing");

    await expect(
      page.getByText(/manually|operator|verified/i),
    ).toBeVisible();
  });
});
