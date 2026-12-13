import { test, expect, type Page } from "@playwright/test";

/**
 * Phase 9C admin management (LIVE backend :3101, synthetic fixtures from
 * backend/.tmp-p9admin-fixture.mjs — 25 restaurants + 1 pending plan-change
 * request): pagination, status filtering, search+pagination, direct plan
 * assignment, plan-change rejection via prompt (incl. empty-reason cancel),
 * and assign-error surfacing. Run with --workers=1.
 */

const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const TOKEN_KEY = "tabletap.token";

async function loginAsAdmin(page: Page): Promise<void> {
  if (!API_BASE.includes(":3101")) {
    throw new Error(`Refusing unsafe E2E API target "${API_BASE}" (want port 3101).`);
  }
  const email = process.env.E2E_ADMIN_EMAIL;
  const password = process.env.E2E_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error("E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD env vars are required");
  }
  const response = await page.request.post(`${API_BASE}/auth/login`, {
    data: { email, password },
  });
  expect(response.ok(), `admin login status ${response.status()}`).toBeTruthy();
  const token = ((await response.json()) as { data?: { token?: string } }).data?.token;
  if (!token) throw new Error("Login response did not include a token");
  if (!page.url().startsWith("http")) {
    await page.goto("/", { waitUntil: "domcontentloaded" });
  }
  await page.evaluate(
    ({ key, t }: { key: string; t: string }) => sessionStorage.setItem(key, t),
    { key: TOKEN_KEY, t: token },
  );
}

const restRow = (page: Page, name: string) =>
  page.locator("tr", { hasText: name }).first();

async function gotoDashboard(page: Page): Promise<void> {
  await loginAsAdmin(page);
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("heading", { name: /tabletap admin/i })).toBeVisible();
}

test.describe.serial("Phase 9C admin management (live)", () => {
  test("pagination: 25 search results span 2 pages of 20 with disjoint rows", async ({ page }) => {
    await gotoDashboard(page);
    await page.getByPlaceholder(/search by name/i).fill("P9 Adm Rest");

    const fixtureRows = page.locator("tr", { hasText: "P9 Adm Rest" });
    const fixtureNumbers = async () => {
      const texts = await fixtureRows.allTextContents();
      return texts
        .map((t) => t.match(/P9 Adm Rest (\d+)/)?.[1])
        .filter((n): n is string => Boolean(n));
    };

    await expect(page.getByText(/page 1 of 2/i)).toBeVisible();
    await expect(fixtureRows).toHaveCount(20);
    const page1Numbers = await fixtureNumbers();
    expect(new Set(page1Numbers).size).toBe(20);

    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText(/page 2 of 2/i)).toBeVisible();
    await expect(fixtureRows).toHaveCount(5);
    const page2Numbers = await fixtureNumbers();
    expect(page2Numbers.some((n) => page1Numbers.includes(n))).toBe(false);
    expect(new Set([...page1Numbers, ...page2Numbers]).size).toBe(25);

    await page.getByRole("button", { name: /^prev$/i }).click();
    await expect(page.getByText(/page 1 of 2/i)).toBeVisible();
    await expect(fixtureRows).toHaveCount(20);
  });

  test("status filter narrows to suspended fixtures only", async ({ page }) => {
    await gotoDashboard(page);
    await page.getByPlaceholder(/search by name/i).fill("P9 Adm Rest");
    await expect(restRow(page, "P9 Adm Rest 24")).toBeVisible();

    // First <select> on the page is the status filter.
    await page.locator("select").first().selectOption("Suspended");
    await expect(restRow(page, "P9 Adm Rest 24")).toBeVisible();
    await expect(restRow(page, "P9 Adm Rest 25")).toBeVisible();
    await expect(restRow(page, "P9 Adm Rest 1")).toHaveCount(0);

    await page.locator("select").first().selectOption("All");
    await expect(restRow(page, "P9 Adm Rest 1")).toBeVisible();
  });

  test("search narrows results and resets pagination to a single page", async ({ page }) => {
    await gotoDashboard(page);
    await page.getByPlaceholder(/search by name/i).fill("P9 Adm Rest 25");
    await expect(restRow(page, "P9 Adm Rest 25")).toBeVisible();
    await expect(page.locator("tr", { hasText: "P9 Adm Rest" })).toHaveCount(1);
    await expect(page.getByText(/page 1 of 2/i)).toHaveCount(0);
  });

  test("direct plan assignment updates the row's displayed plan", async ({ page }) => {
    await gotoDashboard(page);
    await page.getByPlaceholder(/search by name/i).fill("P9 Adm Rest 3");

    const row = restRow(page, "P9 Adm Rest 3");
    await expect(row).toBeVisible();
    await row.getByRole("combobox").selectOption("BASIC");
    await row.getByRole("button", { name: /^apply$/i }).click();

    await expect(restRow(page, "P9 Adm Rest 3").getByText(/Basic · ₹299/)).toBeVisible({ timeout: 15000 });
  });

  test("assignment failure surfaces an error and leaves the row unchanged", async ({ page }) => {
    await gotoDashboard(page);
    await page.getByPlaceholder(/search by name/i).fill("P9 Adm Rest 4");
    const row = restRow(page, "P9 Adm Rest 4");
    await expect(row).toBeVisible();

    await page.route("**/api/admin/restaurants/*/plan", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ success: false, message: "forced assign failure" }),
      });
    });
    await row.getByRole("combobox").selectOption("PRO");
    await row.getByRole("button", { name: /^apply$/i }).click();

    await expect(page.getByRole("alert").first()).toContainText(/forced assign failure/i);
    await expect(restRow(page, "P9 Adm Rest 4").getByText(/Pro · ₹/)).toHaveCount(0);
  });

  test("rejecting a plan-change request: empty reason cancels, reasoned reject removes it", async ({ page }) => {
    await gotoDashboard(page);
    const reqRow = page.locator("tr", { hasText: "P9 Adm Req Diner" }).last();
    await expect(reqRow).toBeVisible();

    let mode: "dismiss" | "accept" = "dismiss";
    page.on("dialog", async (dialog) => {
      if (dialog.type() !== "prompt") throw new Error(`unexpected dialog ${dialog.type()}`);
      if (mode === "dismiss") await dialog.dismiss();
      else await dialog.accept("payment not verified");
    });

    // Empty/cancelled prompt: no-op, request stays.
    await reqRow.getByRole("button", { name: /^reject$/i }).click();
    await expect(reqRow).toBeVisible();

    // Reasoned prompt: request is rejected and leaves the pending list.
    // (The restaurant itself remains in the restaurants table — exactly one
    // row with that name should survive: the restaurants-table row.)
    mode = "accept";
    await reqRow.getByRole("button", { name: /^reject$/i }).click();
    await expect(page.locator("tr", { hasText: "P9 Adm Req Diner" })).toHaveCount(1, { timeout: 15000 });
    await expect(page.getByText(/no pending plan change requests/i)).toBeVisible();
  });
});
