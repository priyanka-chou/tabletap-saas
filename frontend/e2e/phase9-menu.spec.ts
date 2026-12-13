import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Phase 9C.1 menu management (LIVE backend :3101, synthetic owner fixture
 * from backend/.tmp-p9c1-fixture.mjs): list rendering, add/edit/delete via
 * the real modal UI, availability toggling (incl. optimistic revert on API
 * failure), and client-side validation errors. Run with --workers=1.
 */

const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const TOKEN_KEY = "tabletap.token";

function meta(): { email: string; password: string } {
  return JSON.parse(readFileSync(join(process.env.TEMP ?? ".", "opencode", "p9c1-meta.json"), "utf8"));
}

async function loginToken(): Promise<string> {
  const m = meta();
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: m.email, password: m.password }),
  });
  expect(res.status, "fixture owner login").toBe(200);
  return ((await res.json()) as { data: { token: string } }).data.token;
}

async function gotoMenu(page: Page, token: string): Promise<void> {
  if (!API_BASE.includes(":3101")) {
    throw new Error(`Refusing unsafe E2E API target "${API_BASE}" (want port 3101).`);
  }
  if (!page.url().startsWith("http")) {
    await page.goto("/", { waitUntil: "domcontentloaded" });
  }
  await page.evaluate(
    ({ key, t }: { key: string; t: string }) => sessionStorage.setItem(key, t),
    { key: TOKEN_KEY, t: token },
  );
  await page.goto("/restaurant/menu");
}

const card = (page: Page, name: string) =>
  page.locator("article", { hasText: name }).first();

test.describe.serial("Phase 9C menu management (live)", () => {
  let token: string;
  test.beforeAll(async () => {
    token = await loginToken();
  });

  test("menu list renders the empty state for a fresh owner", async ({ page }) => {
    await gotoMenu(page, token);
    await expect(page.getByRole("heading", { name: /^menu$/i })).toBeVisible();
    await expect(page.getByText("No menu items found.")).toBeVisible();
    await expect(page.getByRole("button", { name: /add item/i })).toBeVisible();
  });

  test("add item via modal persists and renders the new card", async ({ page }) => {
    await gotoMenu(page, token);
    await page.getByRole("button", { name: /add item/i }).click();

    const dialog = page.getByRole("dialog", { name: /add menu item/i });
    await expect(dialog).toBeVisible();
    await dialog.locator("#item-name").fill("P9 Burger");
    await dialog.locator("#item-description").fill("Test patty");
    await dialog.locator("#item-category").selectOption("Main Course");
    await dialog.locator("#item-price").fill("250");
    await dialog.getByRole("button", { name: /^add item$/i }).click();

    const created = card(page, "P9 Burger");
    await expect(created).toBeVisible({ timeout: 15000 });
    await expect(created.getByText("₹250")).toBeVisible();
    await expect(created.getByText("Available")).toBeVisible();
  });

  test("edit item updates price in place", async ({ page }) => {
    await gotoMenu(page, token);
    await card(page, "P9 Burger").getByLabel("Edit P9 Burger").click();

    const dialog = page.getByRole("dialog", { name: /edit menu item/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#item-name")).toHaveValue("P9 Burger");
    await dialog.locator("#item-price").fill("275");
    await dialog.getByRole("button", { name: /save changes/i }).click();

    await expect(card(page, "P9 Burger").getByText("₹275")).toBeVisible({ timeout: 15000 });
    await expect(card(page, "P9 Burger").getByText("₹250")).toHaveCount(0);
  });

  test("availability toggle flips off and back on", async ({ page }) => {
    await gotoMenu(page, token);

    await card(page, "P9 Burger").getByLabel("Mark P9 Burger as unavailable").click();
    await expect(card(page, "P9 Burger").getByText("Unavailable")).toBeVisible({ timeout: 15000 });

    await card(page, "P9 Burger").getByLabel("Mark P9 Burger as available").click();
    await expect(card(page, "P9 Burger").getByText("Available")).toBeVisible({ timeout: 15000 });
  });

  test("validation error is shown in the modal and keeps it open", async ({ page }) => {
    await gotoMenu(page, token);
    await page.getByRole("button", { name: /add item/i }).click();
    const dialog = page.getByRole("dialog", { name: /add menu item/i });
    await dialog.locator("#item-name").fill("   ");
    await dialog.locator("#item-price").fill("100");
    await dialog.getByRole("button", { name: /^add item$/i }).click();
    await expect(dialog.getByRole("alert")).toContainText(/item name is required/i);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /^cancel$/i }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("failed availability update reverts optimistic state and surfaces the error", async ({ page }) => {
    await gotoMenu(page, token);
    await expect(card(page, "P9 Burger")).toBeVisible();
    await expect(card(page, "P9 Burger").getByText("Available")).toBeVisible();

    await page.route("**/api/menu/*/availability", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ success: false, message: "forced failure" }),
      });
    });

    await card(page, "P9 Burger").getByLabel("Mark P9 Burger as unavailable").click();
    await expect(page.getByRole("alert").first()).toContainText(/could not update item availability/i);
    // Optimistic flip reverted: the item is Available again with the
    // "mark as unavailable" switch action restored.
    await expect(card(page, "P9 Burger").getByText("Available")).toBeVisible();
    await expect(card(page, "P9 Burger").getByLabel("Mark P9 Burger as unavailable")).toBeVisible();
  });

  test("delete removes the item and restores the empty state", async ({ page }) => {
    await gotoMenu(page, token);
    await card(page, "P9 Burger").getByLabel("Delete P9 Burger").click();
    await expect(card(page, "P9 Burger")).toHaveCount(0);
    await expect(page.getByText("No menu items found.")).toBeVisible();
  });
});
