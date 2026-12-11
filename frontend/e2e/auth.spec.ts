import { test, expect } from "@playwright/test";
import {
  assertLoginPage,
  loginAsOwner,
  logout,
  ownerCredentials,
} from "./helpers";

test.describe("Login page", () => {
  test("loads and shows login form", async ({ page }) => {
    await page.goto("/login");
    await expect(
      page.getByRole("heading", { name: /welcome back/i }),
    ).toBeVisible();
    await expect(page.locator('input[id="email"]')).toBeVisible();
    await expect(page.locator('input[id="password"]')).toBeVisible();
    await expect(page.getByRole("button", { name: /login/i })).toBeVisible();
  });

  test("shows an error for invalid credentials", async ({ page }) => {
    await page.goto("/login");
    await page.locator('input[id="email"]').fill("nonexistent@example.com");
    await page.locator('input[id="password"]').fill("wrongpassword123");
    await page.getByRole("button", { name: /login/i }).click();

    await expect(page.getByRole("alert").first()).toContainText(/failed|invalid|incorrect/i);
  });

  test("valid owner login works when credentials are configured", async ({
    page,
  }) => {
    const creds = ownerCredentials();
    test.skip(
      !creds,
      "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD are not configured",
    );

    await page.goto("/login");
    await page.locator('input[id="email"]').fill(creds.email);
    await page.locator('input[id="password"]').fill(creds.password);
    await page.getByRole("button", { name: /login/i }).click();

    // After successful login, the user is redirected to the dashboard.
    await expect(page).toHaveURL(/.*\/restaurant\/dashboard/);
  });
});

test.describe("Logout and protected route redirect", () => {
  test("redirects to login after logout", async ({ page }) => {
    const creds = ownerCredentials();
    test.skip(
      !creds,
      "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD are not configured",
    );

    // Log in via the real API so the session is authenticated.
    await loginAsOwner(page);

    // Navigate to a protected page to confirm access.
    await page.goto("/restaurant/dashboard");
    await expect(page).toHaveURL(/.*\/restaurant\/dashboard/);

    // Log out by clearing the session token.
    await logout(page);

    // Navigating to a protected page should redirect to /login.
    await page.goto("/restaurant/dashboard");
    await assertLoginPage(page);
  });
});
