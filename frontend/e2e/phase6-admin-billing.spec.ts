import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Phase 6 browser checks (synthetic fixtures, real backend on :3101):
 * super-admin dashboard stats/search, suspend + re-enable via UI, owner
 * billing page + checkout request, admin approval via UI.
 *
 * Requires: backend on :3101, Vite (E2E_BASE_URL, e.g. http://localhost:5174),
 * TEST_API_URL=http://localhost:3101/api, E2E_ADMIN_EMAIL/E2E_ADMIN_PASSWORD
 * for the configured operator, and the Phase 6 browser fixture
 * (backend/.tmp-p6fixture.mjs; meta at %TEMP%/opencode/p6-meta.json).
 * Run with --workers=1: tests share the fixture restaurant sequentially.
 */

const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3001/api";
const TOKEN_KEY = "tabletap.token";

function ownerMeta(): { ownerEmail: string; ownerPassword: string; restaurantName: string } {
  const file = join(process.env.TEMP ?? ".", "opencode", "p6-meta.json");
  return JSON.parse(readFileSync(file, "utf8"));
}

async function loginWith(page: Page, email: string, password: string): Promise<void> {
  if (!API_BASE.includes(":3101")) {
    throw new Error(`Refusing unsafe E2E API target "${API_BASE}" (want port 3101).`);
  }
  const response = await page.request.post(`${API_BASE}/auth/login`, {
    data: { email, password },
  });
  if (!response.ok()) {
    throw new Error(`Login failed with status ${response.status()}`);
  }
  const body = (await response.json()) as { data?: { token?: string } };
  const token = body.data?.token;
  if (!token) throw new Error("Login response did not include a token");
  if (!page.url().startsWith("http")) {
    await page.goto("/", { waitUntil: "domcontentloaded" });
  }
  await page.evaluate(
    ({ key, t }: { key: string; t: string }) => {
      sessionStorage.setItem(key, t);
    },
    { key: TOKEN_KEY, t: token },
  );
}

async function loginAsAdmin(page: Page): Promise<void> {
  const email = process.env.E2E_ADMIN_EMAIL;
  const password = process.env.E2E_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error("E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD env vars are required");
  }
  await loginWith(page, email, password);
}

async function loginAsFixtureOwner(page: Page): Promise<void> {
  const meta = ownerMeta();
  await loginWith(page, meta.ownerEmail, meta.ownerPassword);
}

test.describe("Phase 6 admin & billing (browser)", () => {
  test("admin dashboard shows platform stats and finds the restaurant via search", async ({ page }) => {
    const meta = ownerMeta();
    await loginAsAdmin(page);
    await page.goto("/admin/dashboard");

    await expect(page.getByRole("heading", { name: /tabletap admin/i })).toBeVisible();
    await expect(page.getByText("Platform activity")).toBeVisible();
    await expect(page.getByText("Active subscriptions")).toBeVisible();
    await expect(page.getByText("Configured").first()).toBeVisible();

    await page.getByPlaceholder(/search by name/i).fill(meta.restaurantName);
    await expect(page.getByText(meta.restaurantName)).toBeVisible();
  });

  test("admin can suspend and re-enable a restaurant from the dashboard UI", async ({ page }) => {
    const meta = ownerMeta();
    page.on("dialog", async (dialog) => {
      await dialog.accept();
    });
    await loginAsAdmin(page);
    await page.goto("/admin/dashboard");
    await page.getByPlaceholder(/search by name/i).fill(meta.restaurantName);

    const row = page.locator("tr", { hasText: meta.restaurantName });
    await row.getByRole("button", { name: /^suspend$/i }).click();
    // Assert persisted row state (not the transient success banner, which a
    // debounced search refetch clears).
    await expect(row.getByText("Suspended")).toBeVisible();
    await expect(row.getByRole("button", { name: /re-enable/i })).toBeVisible();

    await row.getByRole("button", { name: /re-enable/i }).click();
    await expect(row.getByText("Active").first()).toBeVisible();
    await expect(row.getByRole("button", { name: /^suspend$/i })).toBeVisible();
  });

  test("owner billing page shows the trial plan and checkout creates a pending request", async ({ page }) => {
    await loginAsFixtureOwner(page);
    await page.goto("/restaurant/billing");

    await expect(page.getByRole("heading", { name: /billing/i })).toBeVisible();
    await expect(page.getByText(/current plan/i).first()).toBeVisible();

    const basicCard = page.locator("article", { hasText: "Basic" }).first();
    await basicCard.getByRole("button", { name: /request upgrade/i }).click();
    await expect(page.getByText(/request to switch to basic submitted/i)).toBeVisible();
    await expect(page.getByText(/pending approval/i).first()).toBeVisible();
  });

  test("admin approves the pending request in the UI; owner then sees Basic as current", async ({ page }) => {
    const meta = ownerMeta();
    await loginAsAdmin(page);
    await page.goto("/admin/dashboard");

    await expect(
      page.getByRole("heading", { name: "Plan change requests", exact: true }),
    ).toBeVisible();
    const reqRow = page.locator("tr", { hasText: meta.restaurantName }).last();
    await reqRow.getByRole("button", { name: /^approve$/i }).click();
    await expect(page.getByText(/no pending plan change requests/i)).toBeVisible();

    await loginAsFixtureOwner(page);
    await page.goto("/restaurant/billing");
    await expect(page.getByText(/current plan/i).first()).toBeVisible();
    const basicCard = page.locator("article", { hasText: "Basic" }).first();
    await expect(basicCard.getByRole("button", { name: /current plan/i })).toBeVisible();
  });
});
