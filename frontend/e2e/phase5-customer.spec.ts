import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Phase 5 customer-panel browser checks (synthetic fixture only):
 * QR menu load + unavailable-item hiding + invalid-token error; cart
 * add/quantity/remove, refresh persistence, per-table cart isolation;
 * checkout → tracking → cancel item → cancel order → refresh persistence.
 *
 * Requires: backend on :3101 with the Phase 5 browser fixture (created by
 * backend/.tmp-p5fixture.mjs, tokens at %TEMP%/opencode/p5-tokens.json),
 * Vite dev server (E2E_BASE_URL, e.g. http://localhost:5174),
 * TEST_API_URL=http://localhost:3101/api.
 */
function fixture(): { tokenA: string; tokenB: string; restaurantName: string } {
  const file =
    process.env.P5_TOKENS_FILE ??
    join(process.env.TEMP ?? ".", "opencode", "p5-tokens.json");
  return JSON.parse(readFileSync(file, "utf8"));
}

test.describe("Phase 5 customer panel (browser)", () => {
  test("QR menu loads restaurant + table, hides unavailable items, rejects bad tokens", async ({ page }) => {
    const f = fixture();
    await page.goto(`/customer/menu?table=${f.tokenA}`);

    await expect(page.getByText(f.restaurantName)).toBeVisible();
    await expect(page.getByText("Table 5", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("P5B Burger")).toBeVisible();
    await expect(page.getByText("P5B SecretDish")).toHaveCount(0);

    await page.goto("/customer/menu?table=definitely-bogus-token");
    await expect(page.getByText(/Invalid table QR code/)).toBeVisible();
  });

  test("cart: add, quantity change, remove, refresh persistence, per-table isolation", async ({ page }) => {
    const f = fixture();
    const summary = page.getByLabel("Order summary");
    await page.goto(`/customer/menu?table=${f.tokenA}`);

    await page.getByLabel("Add P5B Burger to cart").click();
    await expect(page.getByText("1 in cart")).toBeVisible();

    await page.getByLabel("Increase P5B Burger quantity").first().click();
    await expect(page.getByText("2 in cart")).toBeVisible();
    await expect(summary.getByText("₹200").first()).toBeVisible();

    await page.getByLabel("Decrease P5B Burger quantity").first().click();
    await expect(page.getByText("1 in cart")).toBeVisible();

    // Refresh persistence: cart restored from localStorage after reload.
    await page.reload();
    await expect(page.getByText("1 in cart")).toBeVisible();

    await page.getByLabel("Add P5B Fries to cart").click();
    await page.getByLabel("Remove P5B Burger from cart").click();
    await expect(page.getByLabel("Add P5B Burger to cart")).toBeVisible();
    await expect(summary.getByText("P5B Fries")).toBeVisible();

    // Per-table isolation: a different QR table starts with an empty cart.
    await page.goto(`/customer/menu?table=${f.tokenB}`);
    await expect(page.getByText("Your cart is empty")).toBeVisible();
    await expect(page.getByLabel("Add P5B Fries to cart")).toBeVisible();

    // Back on table A the fries cart is still there (persisted per token).
    await page.goto(`/customer/menu?table=${f.tokenA}`);
    await expect(page.getByText("1 in cart")).toBeVisible();
    await expect(page.getByLabel("Add P5B Burger to cart")).toBeVisible();
  });

  test("checkout → tracking → cancel item → cancel order → refresh shows Cancelled", async ({ page }) => {
    const f = fixture();
    await page.goto(`/customer/menu?table=${f.tokenA}`);

    await page.getByLabel("Add P5B Burger to cart").click();
    await page.getByLabel("Increase P5B Burger quantity").first().click();
    await page.getByLabel("Add P5B Fries to cart").click();

    await page.getByRole("button", { name: /place order/i }).first().click();
    await expect(page.getByText("Order placed!")).toBeVisible();

    await page.getByRole("link", { name: /track your order/i }).click();
    await expect(page).toHaveURL(/\/customer\/order\//);
    await expect(page.getByText("New").first()).toBeVisible();
    // 2×100 + 50 = 250 subtotal; 10% tax = 25; total 275.
    await expect(page.getByText("₹275").first()).toBeVisible();

    // Cancel the fries line while New; totals drop to the burger-only ₹220.
    await page.getByLabel("Cancel P5B Fries").click();
    await page.getByRole("button", { name: /yes, cancel item/i }).click();
    await expect(page.getByText(/P5B Fries cancelled successfully/)).toBeVisible();
    await expect(page.getByText("₹220").first()).toBeVisible();

    // Cancel the whole order, then refresh: still Cancelled (URL-driven tracking).
    await page.getByRole("button", { name: /^cancel order$/i }).click();
    await page.getByRole("button", { name: /yes, cancel order/i }).click();
    await expect(page.getByText(/Order cancelled successfully/)).toBeVisible();
    await expect(page.getByText("Order cancelled").first()).toBeVisible();

    await page.reload();
    await expect(page.getByText("Order cancelled").first()).toBeVisible();
  });
});
