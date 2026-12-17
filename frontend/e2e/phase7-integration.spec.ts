import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/**
 * Phase 7 combined kitchen integration (LIVE backend :3101 + PostgreSQL
 * fixtures, no mocked success): customer QR order → KDS appearance →
 * customer item cancellation marking → Preparing→Ready→Served advances →
 * payment recording + completion → table release → same-status replay
 * no-op → numbering/pagination → tenant isolation in a second browser
 * session. Fixtures: backend/.tmp-p7fixture.mjs
 * (meta at %TEMP%/opencode/p7-meta.json). Run with --workers=1.
 */

const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const TOKEN_KEY = "tabletap.token";

// Minimal JSON shapes for the API responses this spec reads.
type PlacedOrderJson = {
  data: {
    number: number;
    trackingToken: string;
    items: Array<{ id: string; name: string }>;
  };
};
type CompletedOrdersJson = {
  data: {
    orders: Array<{
      id: string;
      number: number;
      paymentMethod: string | null;
      paymentStatus: string | null;
      completedAt: string | null;
    }>;
  };
};
type TablesJson = { data: Array<{ number: number; status: string }> };
type NotificationsJson = {
  data?:
    | { notifications?: Array<{ orderId: string | null }> }
    | Array<{ orderId: string | null }>;
};
type OrderDetailJson = {
  data: { completedAt: string | null; paymentMethod: string | null };
};
type CreatedOrderJson = { data: { number: number } };
type PaginatedOrdersJson = { data: { pagination: { pageSize: number } } };

function meta(): {
  a: { email: string; password: string };
  b: { email: string; password: string };
  qrToken: string;
  burgerId: string;
  friesId: string;
} {
  return JSON.parse(readFileSync(join(process.env.TEMP ?? ".", "opencode", "p7-meta.json"), "utf8"));
}

async function loginViaApi(email: string, password: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status, `login ${email}`).toBe(200);
  const body = (await res.json()) as { data: { token: string } };
  return body.data.token;
}

async function apiJson<T = unknown>(
  method: string,
  path: string,
  token: string | undefined,
  body?: unknown,
): Promise<{ status: number; json: T }> {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, json };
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

test.describe.serial("Phase 7 kitchen integration (live)", () => {
  test("QR order → KDS → cancel-item marking → advances → payment → release → replay → numbering → isolation", async ({ page }) => {
    const m = meta();
    const tokenA = await loginViaApi(m.a.email, m.a.password);
    const tokenB = await loginViaApi(m.b.email, m.b.password);

    // 1) Customer places a QR order (Burger x2 + Fries x1) on A's table 9.
    const placed = await apiJson<PlacedOrderJson>("POST", `/public/qr/${m.qrToken}/orders`, undefined, {
      items: [
        { menuItemId: m.burgerId, quantity: 2 },
        { menuItemId: m.friesId, quantity: 1 },
      ],
      orderKey: randomBytes(16).toString("hex"),
    });
    expect(placed.status).toBe(201);
    const orderNumber = placed.json.data.number;
    const trackingToken = placed.json.data.trackingToken;
    const friesLine = placed.json.data.items.find((i) => i.name === "Int Fries");
    expect(friesLine).toBeTruthy();

    // 2) Owner A opens the kitchen: order appears in New (via socket/REST).
    await loginInBrowser(page, tokenA);
    await page.goto("/restaurant/kitchen");
    const newCard = columnCard(page, "New", orderNumber);
    await expect(newCard).toBeVisible({ timeout: 15000 });
    await expect(newCard.getByText("Int Burger")).toBeVisible();
    await expect(newCard.getByText("x2")).toBeVisible();
    await expect(newCard.getByText("Table 9")).toBeVisible();

    // 3) Customer cancels the Fries line while New → KDS marks it Cancelled
    //    (live via order:item-cancelled refetch), Burger untouched.
    const cancelRes = await apiJson("POST", "/public/orders/cancel-item", undefined, {
      token: trackingToken,
      itemId: friesLine.id,
    });
    expect(cancelRes.status).toBe(200);
    const friesRow = newCard.locator("li", { hasText: "Int Fries" });
    await expect(friesRow.getByText("Cancelled")).toBeVisible({ timeout: 15000 });
    await expect(friesRow.locator("span", { hasText: "Int Fries" }).first()).toHaveClass(/line-through/);
    await expect(newCard.locator("li", { hasText: "Int Burger" }).getByText("Cancelled")).toHaveCount(0);

    // 4) Kitchen advances Preparing → Ready → Served (live column moves).
    await newCard.getByRole("button", { name: /move to preparing/i }).click();
    await expect(columnCard(page, "Preparing", orderNumber)).toBeVisible({ timeout: 15000 });
    await columnCard(page, "Preparing", orderNumber)
      .getByRole("button", { name: /move to ready/i })
      .click();
    await expect(columnCard(page, "Ready", orderNumber)).toBeVisible({ timeout: 15000 });
    await columnCard(page, "Ready", orderNumber)
      .getByRole("button", { name: /move to served/i })
      .click();
    await expect(columnCard(page, "Served", orderNumber)).toBeVisible({ timeout: 15000 });

    // 5) Payment recording on completion (Cash / Paid), then verify via API:
    //    payment persisted, table released.
    const servedCard = columnCard(page, "Served", orderNumber);
    await servedCard.getByLabel("Payment method").selectOption("Cash");
    await servedCard.getByRole("button", { name: /move to completed/i }).click();
    await expect(columnCard(page, "Completed", orderNumber)).toBeVisible({ timeout: 15000 });

    // The public response omits the internal id; resolve it via the list.
    const list = await apiJson<CompletedOrdersJson>("GET", `/orders?status=Completed&page=1&pageSize=10`, tokenA);
    const completed = list.json.data.orders.find((o) => o.number === orderNumber);
    expect(completed, "completed order must be listable by owner A").toBeTruthy();
    if (!completed) throw new Error("completed order must be listable by owner A");
    expect(completed.paymentMethod).toBe("Cash");
    expect(completed.paymentStatus).toBe("Paid");
    expect(completed.completedAt).toBeTruthy();

    const tables = await apiJson<TablesJson>("GET", "/tables", tokenA);
    const table9 = tables.json.data.find((t) => t.number === 9);
    expect(table9?.status).toBe("Available");

    // 6) Same-status replay: no completedAt/payment change, no new notification.
    const notifsBefore = await apiJson<NotificationsJson>("GET", "/notifications", tokenA);
    const countFor = (j: NotificationsJson) =>
      (j.data?.notifications ?? j.data ?? []).filter((n) => n.orderId === completed.id).length;
    const before = countFor(notifsBefore.json);
    const replay = await apiJson("PATCH", `/orders/${completed.id}/status`, tokenA, {
      status: "Completed",
      paymentMethod: "UPI",
    });
    expect(replay.status).toBe(200);
    const after = await apiJson<OrderDetailJson>("GET", `/orders/${completed.id}`, tokenA);
    expect(after.json.data.completedAt).toBe(completed.completedAt);
    expect(after.json.data.paymentMethod).toBe("Cash");
    const notifsAfter = await apiJson<NotificationsJson>("GET", "/notifications", tokenA);
    expect(countFor(notifsAfter.json)).toBe(before);

    // 7) Numbering continues uniquely; pagination cap enforced.
    const mk = async () =>
      apiJson<CreatedOrderJson>("POST", "/orders", tokenA, {
        items: [{ name: "Int Burger", price: 100, quantity: 1 }],
        orderKey: randomBytes(16).toString("hex"),
      });
    const n1 = await mk();
    const n2 = await mk();
    expect(n1.status).toBe(201);
    expect(n2.status).toBe(201);
    expect(n2.json.data.number).toBe(n1.json.data.number + 1);
    const capped = await apiJson<PaginatedOrdersJson>("GET", "/orders?page=1&pageSize=101", tokenA);
    expect(capped.json.data.pagination.pageSize).toBe(100);

    // 8) Tenant isolation: owner B's kitchen never shows A's order.
    await loginInBrowser(page, tokenB);
    await page.goto("/restaurant/kitchen");
    await expect(page.getByRole("heading", { name: /^kitchen$/i })).toBeVisible();
    await expect(columnCard(page, "Completed", orderNumber)).toHaveCount(0);
    await expect(columnCard(page, "New", orderNumber)).toHaveCount(0);
  });
});
