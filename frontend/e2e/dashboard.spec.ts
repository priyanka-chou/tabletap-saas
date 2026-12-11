import { test, expect } from "@playwright/test";
import { loginAsOwner, ownerCredentials } from "./helpers";

test.describe("Dashboard page", () => {
  test("loads successfully for an authenticated owner", async ({ page }) => {
    const creds = ownerCredentials();
    test.skip(
      !creds,
      "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD are not configured",
    );

    await loginAsOwner(page);
    await page.goto("/restaurant/dashboard");
    await expect(page).toHaveURL(/.*\/restaurant\/dashboard/);
    await expect(
      page.getByRole("heading", { name: /welcome back/i }),
    ).toBeVisible();
  });
});
