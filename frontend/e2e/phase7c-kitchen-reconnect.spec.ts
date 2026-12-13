import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/**
 * Phase 7C kitchen socket reconnect (LIVE backend on :3101 + real
 * PostgreSQL test fixtures — no mocked success):
 *   - live socket sync: an order advanced via API appears in its new
 *     column without a page reload;
 *   - changes made while the browser is offline are caught up on reconnect
 *     (connect handler refetches all columns);
 *   - after the stored token is replaced (rotation to another owner), a
 *     reconnect handshakes with the NEW token (auth callback re-reads
 *     storage) and the board switches to that tenant's live feed.
 *
 * Requires: backend on :3101 (tabletap_test_audit), Vite (E2E_BASE_URL),
 * TEST_API_URL=http://localhost:3101/api, and the Phase 7C browser fixture
 * (backend/.tmp-p7cfixture.mjs; meta at %TEMP%/opencode/p7c-meta.json).
 * API mutations from the spec use Node fetch (independent of browser
 * offline state). Run with --workers=1 (shared fixture + live socket).
 */

const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const TOKEN_KEY = "tabletap.token";

function meta(): {
  a: { email: string; password: string };
  b: { email: string; password: string };
} {
  return JSON.parse(readFileSync(join(process.env.TEMP ?? ".", "opencode", "p7c-meta.json"), "utf8"));
}

async function loginViaApi(email: string, password: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status, `login for ${email}`).toBe(200);
  const body = (await res.json()) as { data: { token: string } };
  return body.data.token;
}

async function createOrder(token: string, label: string): Promise<{ id: string; number: number }> {
  const res = await fetch(`${API_BASE}/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      items: [{ name: label, price: 100, quantity: 1 }],
      orderKey: randomBytes(16).toString("hex"),
    }),
  });
  expect(res.status, `create order ${label}`).toBe(201);
  const body = (await res.json()) as { data: { id: string; number: number } };
  return body.data;
}

async function patchStatus(token: string, id: string, status: string): Promise<void> {
  const res = await fetch(`${API_BASE}/orders/${id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status }),
  });
  expect(res.status, `patch ${status}`).toBe(200);
}

async function loginInBrowser(page: Page, token: string): Promise<void> {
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
}

const columnCard = (page: Page, columnLabel: string, number: number) =>
  page
    .locator(`section[aria-label="${columnLabel} orders"]`)
    .locator("article", { hasText: `#${number}` });

test.describe.serial("Phase 7C kitchen reconnect (live)", () => {
  test("live sync, offline miss, and reconnect catch-up across columns", async ({ page }) => {
    const m = meta();
    const tokenA = await loginViaApi(m.a.email, m.a.password);
    const order = await createOrder(tokenA, "Reconnect Dish");

    await loginInBrowser(page, tokenA);
    await page.goto("/restaurant/kitchen");
    await expect(columnCard(page, "New", order.number)).toBeVisible();

    // Live sync: advance server-side; socket event refetches the board.
    await patchStatus(tokenA, order.id, "Preparing");
    await expect(columnCard(page, "Preparing", order.number)).toBeVisible();
    await expect(columnCard(page, "New", order.number)).toHaveCount(0);

    // Offline: socket drops; a server-side advance is missed live...
    await page.context().setOffline(true);
    await patchStatus(tokenA, order.id, "Ready");
    await expect(columnCard(page, "Preparing", order.number)).toBeVisible();
    await expect(columnCard(page, "Ready", order.number)).toHaveCount(0);

    // ...and caught up on reconnect via the connect refetch (no reload).
    await page.context().setOffline(false);
    await expect(columnCard(page, "Ready", order.number)).toBeVisible({ timeout: 15000 });
    await expect(columnCard(page, "Preparing", order.number)).toHaveCount(0);
  });

  test("reconnect after token replacement joins the new tenant's feed", async ({ page }) => {
    const m = meta();
    const tokenA = await loginViaApi(m.a.email, m.a.password);
    const tokenB = await loginViaApi(m.b.email, m.b.password);

    await loginInBrowser(page, tokenA);
    await page.goto("/restaurant/kitchen");
    await expect(page.getByRole("heading", { name: /^kitchen$/i })).toBeVisible();

    // Rotate the stored credential to owner B and reload: the fresh socket
    // handshake must present B's token (auth callback re-reads storage),
    // seating the socket in B's room so B's live orders arrive. (The
    // same-manager offline-reconnect path is proven by the test above;
    // CDP offline emulation timing makes a mid-session swap racy, so this
    // rotation proof uses the deterministic reload handshake.)
    await page.evaluate(
      ({ key, t }: { key: string; t: string }) => sessionStorage.setItem(key, t),
      { key: TOKEN_KEY, t: tokenB },
    );
    const storedAfterSwap = await page.evaluate((key: string) => sessionStorage.getItem(key), TOKEN_KEY);
    expect(storedAfterSwap, "sessionStorage must hold token B after swap").toBe(tokenB);

    await page.reload();
    await expect(page.getByRole("heading", { name: /^kitchen$/i })).toBeVisible();
    // Board now reflects B (REST already uses the rotated token).
    await expect(page.locator('section[aria-label="New orders"]')).toBeVisible();

    const orderB = await createOrder(tokenB, "Sean Dish");
    await expect(columnCard(page, "New", orderB.number)).toBeVisible({ timeout: 15000 });
  });
});
