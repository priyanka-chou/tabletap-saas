import { expect, type Page } from "@playwright/test";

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

// Test runs must target the isolated test backend (port 3101), never the
// dev backend (3001). Set TEST_API_URL=http://localhost:3101/api in the
// environment; loginAsOwner() refuses any other port.
const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3001/api";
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
  if (!API_BASE.includes(":3101")) {
    throw new Error(
      `Refusing unsafe E2E API target "${API_BASE}" (want port 3101). Set TEST_API_URL=http://localhost:3101/api.`,
    );
  }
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

  // sessionStorage is origin-scoped: on a fresh about:blank page the
  // evaluate() call is denied (SecurityError). Navigate to the app origin
  // first so the token lands in the right origin's storage. Regression:
  // this ordering bug made every loginAsOwner-based spec fail before any
  // assertion ran (previously hidden because the specs skipped without
  // E2E credentials).
  if (!page.url().startsWith("http")) {
    await page.goto("/", { waitUntil: "domcontentloaded" });
  }
  // TOKEN_KEY must be passed as an argument: Playwright serializes the
  // function body into the browser, where Node-side closure variables
  // (TOKEN_KEY) do not exist (ReferenceError in page context).
  await page.evaluate(
    ({ key, t }: { key: string; t: string }) => {
      sessionStorage.setItem(key, t);
    },
    { key: TOKEN_KEY, t: token },
  );
}

/**
 * Clear the stored authentication token, simulating logout.
 */
export async function logout(page: Page): Promise<void> {
  await page.evaluate((key: string) => {
    sessionStorage.removeItem(key);
  }, TOKEN_KEY);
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
