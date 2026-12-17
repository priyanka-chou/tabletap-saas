import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/**
 * Phase 9C orders page realtime (LIVE backend :3101, synthetic fixtures
 * from backend/.tmp-p9rest-fixture.mjs — 21 seeded orders: #1,#2 Completed,
 * rest New): list load + pagination, status/date filters, live new-order
 * prepend (+ total sync), live status-event update, owner cancel with
 * optimistic reconciliation, reject-dialog dismissal, tenant isolation.
 * Run with --workers=1.
 */

const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const TOKEN_KEY = "tabletap.token";

type Meta = {
  orders: { email: string; password: string; qrToken: string; itemId: string };
  other: { email: string; password: string };
};

function meta(): Meta {
  return JSON.parse(readFileSync(join(process.env.TEMP ?? ".", "opencode", "p9rest-meta.json"), "utf8"));
}

async function loginViaApi(email: string, password: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status, `login ${email}`).toBe(200);
  return ((await res.json()) as { data: { token: string } }).data.token;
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

const orderCard = (page: Page, number: number) =>
  page.locator("article.order-card", { hasText: new RegExp(`#${number}(?![0-9])`) });

test.describe.serial("Phase 9C orders page realtime (live)", () => {
  test("list, pagination, filters, live updates, cancel/reject, isolation", async ({ page }) => {
    const m = meta();
    const token = await loginViaApi(m.orders.email, m.orders.password);

    // 1) List loads with server-paginated total; page 1 shows newest 20.
    await loginInBrowser(page, token);
    await page.goto("/restaurant/orders");
    await expect(page.getByText("21 orders")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article.order-card")).toHaveCount(20);
    await expect(orderCard(page, 21)).toBeVisible();
    await expect(orderCard(page, 1)).toHaveCount(0);
    await expect(page.getByText(/page 1 of 2/i)).toBeVisible();

    // Pagination: page 2 holds only the oldest order (#1).
    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText(/page 2 of 2/i)).toBeVisible();
    await expect(page.locator("article.order-card")).toHaveCount(1);
    await expect(orderCard(page, 1)).toBeVisible();
    await page.getByRole("button", { name: /^previous$/i }).click();
    await expect(page.getByText(/page 1 of 2/i)).toBeVisible();

    // 2) Status filter: Completed shows only the two seeded completions.
    await page.getByRole("button", { name: /^completed$/i }).click();
    await expect(page.getByText("2 orders")).toBeVisible({ timeout: 15000 });
    await expect(orderCard(page, 2).getByText("Completed")).toBeVisible();
    await expect(orderCard(page, 21)).toHaveCount(0);
    await page.getByRole("button", { name: /^all$/i }).click();
    await expect(page.getByText("21 orders")).toBeVisible({ timeout: 15000 });

    // 3) Date filter into the future empties the list; clearing restores it.
    await page.locator('input[type="date"]').first().fill("2027-01-01");
    await expect(page.getByText("No orders found.")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: /clear dates/i }).click();
    await expect(orderCard(page, 21)).toBeVisible({ timeout: 15000 });

    // 4) Live new order (public QR) prepends without reload; total syncs.
    const placed = await fetch(`${API_BASE}/public/qr/${m.orders.qrToken}/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ menuItemId: m.orders.itemId, quantity: 1 }],
        orderKey: randomBytes(16).toString("hex"),
      }),
    });
    expect(placed.status).toBe(201);
    const placedBody = (await placed.json()) as { data: { number: number; id?: string } };
    const newNumber = placedBody.data.number;
    await expect(orderCard(page, newNumber)).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("22 orders")).toBeVisible({ timeout: 15000 });
    await expect(orderCard(page, newNumber)).toHaveCount(1);

    // 5) Live status event updates the card badge in place.
    // Resolve the internal id via the owner list API. pageSize=100 (not 10)
    // because seeded fixture rows carry SQL now() timestamps ~5.5h ahead of
    // Prisma-written rows (timestamp(3) without tz), so the new order does
    // not sort first — production rows are all Prisma-written and ordered
    // consistently; this only affects the synthetic seed.
    const list = await fetch(`${API_BASE}/orders?status=New&page=1&pageSize=100`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const listJson = (await list.json()) as { data: { orders: Array<{ id: string; number: number }> } };
    const created = listJson.data.orders.find((o) => o.number === newNumber);
    expect(created, "created order must resolve via owner list").toBeTruthy();
    const patchRes = await fetch(`${API_BASE}/orders/${created!.id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: "Preparing" }),
    });
    expect(patchRes.status).toBe(200);
    await expect(orderCard(page, newNumber).getByText("Preparing")).toBeVisible({ timeout: 15000 });

    // 6) Owner cancel: confirm dialog -> optimistic Cancelled + toast.
    await orderCard(page, newNumber).getByLabel("Cancel order").click();
    const confirm = page.getByRole("dialog", { name: /confirm order action/i });
    await expect(confirm.getByText(/cancel this order\?/i)).toBeVisible();
    await confirm.getByRole("button", { name: /yes, cancel/i }).click();
    await expect(orderCard(page, newNumber).getByText("Cancelled")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/order cancelled\./i)).toBeVisible({ timeout: 15000 });

    // 7) Reject dialog dismiss keeps the order untouched.
    await orderCard(page, 21).getByLabel("Reject order").click();
    const rejectConfirm = page.getByRole("dialog", { name: /confirm order action/i });
    await expect(rejectConfirm.getByText(/reject this order\?/i)).toBeVisible();
    await rejectConfirm.getByRole("button", { name: /no, keep it/i }).click();
    await expect(orderCard(page, 21).getByText("New")).toBeVisible();

    // 8) Tenant isolation: another owner's orders page is empty.
    const tokenB = await loginViaApi(m.other.email, m.other.password);
    await loginInBrowser(page, tokenB);
    await page.goto("/restaurant/orders");
    await expect(page.getByText("No orders found.")).toBeVisible({ timeout: 15000 });
    await expect(orderCard(page, newNumber)).toHaveCount(0);
  });
});
