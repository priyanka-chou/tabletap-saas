import type { Page } from "@playwright/test";

/**
 * Shared helpers for TableTap E2E tests.
 *
 * Authentication is performed against the real backend API
 * (POST /api/auth/login) using credentials from environment variables.
 * The returned JWT is stored in sessionStorage so that ProtectedRoute
 * and the axios interceptor treat the session as authenticated.
 *
 * No credentials are ever hardcoded or printed.
 */

const API_BASE = "http://localhost:3001/api";
const TOKEN_KEY = "tabletap.token";

/**
 * Returns the configured owner credentials, or undefined when not set.
 * Tests that require credentials should skip when either value is missing.
 */
export function ownerCredentials(): {
  email: string;
  password: string;
} | undefined {
  const email = process.env.E2E_OWNER_EMAIL;
  const password = process.env.E2E_OWNER_PASSWORD;
  if (!email || !password) return undefined;
  return { email, password };
}

/**
 * Log in as the configured owner via the real backend login endpoint and
 * persist the JWT in sessionStorage so the frontend treats the session
 * as authenticated.
 *
 * Throws if credentials are not configured or the login request fails.
 */
export async function loginAsOwner(page: Page): Promise<void> {
  const creds = ownerCredentials();
  if (!creds) {
    throw new Error(
      "E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD environment variables are required",
    );
  }

  const response = await page.request.post(`${API_BASE}/auth/login`, {
    data: {
      email: creds.email,
      password: creds.password,
    },
  });

  if (!response.ok()) {
    const body = await response.json().catch(() => ({}));
    throw new Error(
      `Login failed with status ${response.status()}: ${
        body.message ?? "unknown error"
      }`,
    );
  }

  const body = (await response.json()) as {
    data?: { token?: string };
  };
  const token = body.data?.token;
  if (!token) {
    throw new Error("Login response did not include a token");
  }

  await page.evaluate((t: string) => {
    sessionStorage.setItem(TOKEN_KEY, t);
  }, token);
}

/**
 * Clear the stored authentication token, simulating logout.
 */
export async function logout(page: Page): Promise<void> {
  await page.evaluate(() => {
    sessionStorage.removeItem(TOKEN_KEY);
  });
}

/**
 * Assert that the current page is the login page.
 */
export async function assertLoginPage(page: Page): Promise<void> {
  await expect(page).toHaveURL(/.*\/login/);
  await expect(
    page.getByRole("heading", { name: /welcome back/i }),
  ).toBeVisible();
}
