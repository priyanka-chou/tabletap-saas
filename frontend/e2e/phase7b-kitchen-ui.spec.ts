import { test, expect, type Page } from "@playwright/test";

/**
 * Phase 7B kitchen UI correctness — fully mocked at the network layer
 * (same convention as kitchen-pagination.spec.ts; no backend or database):
 *   - customer-cancelled line items are marked "Cancelled" + struck through
 *     and never presented as active preparation work; active items unchanged;
 *   - payment method/status selection is independent per Served card;
 *   - completing one order clears only its own selection;
 *   - column refetches do not scramble other cards' payment state.
 */

interface Row {
  id: string;
  number: number;
  status: string;
  placedAt: string;
  tableId: string;
  table: { id: string; number: number } | null;
  items: Array<{ id: string; name: string; quantity: number; price: number; status: string }>;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paymentMethod: string | null;
  paymentStatus: string | null;
  notes: string | null;
  completedAt: string | null;
}

interface PatchRecord {
  id: string;
  body: Record<string, unknown>;
}

function makeOrder(
  id: string,
  number: number,
  status: string,
  minuteOffset: number,
  items: Row["items"],
): Row {
  return {
    id,
    number,
    status,
    placedAt: new Date(Date.UTC(2026, 11, 13, 12, 0, 0) + minuteOffset * 60_000).toISOString(),
    tableId: "table-1",
    table: { id: "table-1", number: 3 },
    items,
    subtotal: 300,
    tax: 0,
    discount: 0,
    total: 300,
    paymentMethod: null,
    paymentStatus: null,
    notes: null,
    completedAt: null,
  };
}

function makeDataset(): Row[] {
  return [
    // New order with one customer-cancelled line (Fries) and one active (Burger).
    makeOrder("order-501", 501, "New", 50, [
      { id: "line-501a", name: "Burger", quantity: 2, price: 100, status: "Active" },
      { id: "line-501b", name: "Fries", quantity: 1, price: 50, status: "Cancelled" },
    ]),
    // Ready order used to force a Served-column refetch in test 4.
    makeOrder("order-701", 701, "Ready", 40, [
      { id: "line-701", name: "Pasta", quantity: 1, price: 150, status: "Active" },
    ]),
    // Two Served orders for payment-isolation tests.
    makeOrder("order-801", 801, "Served", 30, [
      { id: "line-801", name: "Steak", quantity: 1, price: 300, status: "Active" },
    ]),
    makeOrder("order-802", 802, "Served", 20, [
      { id: "line-802", name: "Salad", quantity: 1, price: 200, status: "Active" },
    ]),
  ];
}

async function mockKitchenApis(page: Page): Promise<PatchRecord[]> {
  const dataset = makeDataset();
  const patches: PatchRecord[] = [];
  const envelope = (data: unknown) => JSON.stringify({ success: true, message: "ok", data });

  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: envelope({
        id: "user-1",
        name: "Owner",
        email: "owner@test.local",
        role: "OWNER",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        restaurantName: "Testaurant",
        isVerified: true,
        restaurant: null,
        subscription: null,
      }),
    });
  });

  await page.route("**/api/notifications**", async (route) => {
    const isUnread = route.request().url().includes("unread-count");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: envelope(
        isUnread
          ? { count: 0 }
          : { notifications: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 } },
      ),
    });
  });

  await page.route("**/api/orders**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();

    if (method === "PATCH") {
      const segments = url.pathname.split("/").filter(Boolean);
      const id = segments[segments.length - 2];
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const row = dataset.find((r) => r.id === id);
      if (row && typeof body.status === "string") {
        patches.push({ id, body });
        row.status = body.status;
        if (typeof body.paymentMethod === "string") row.paymentMethod = body.paymentMethod;
        if (typeof body.paymentStatus === "string") row.paymentStatus = body.paymentStatus;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: envelope(row ?? null) });
      return;
    }

    const status = url.searchParams.get("status");
    const filtered = dataset
      .filter((r) => !status || r.status === status)
      .sort((a, b) => b.placedAt.localeCompare(a.placedAt));

    if (url.searchParams.has("page") || url.searchParams.has("pageSize")) {
      const pageNum = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const orders = filtered.slice((pageNum - 1) * pageSize, pageNum * pageSize);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: envelope({ orders, pagination: { page: pageNum, pageSize, total, totalPages } }),
      });
      return;
    }

    const limit = Number(url.searchParams.get("limit") ?? "0");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: envelope(limit > 0 ? filtered.slice(0, limit) : filtered),
    });
  });

  return patches;
}

async function gotoKitchen(page: Page): Promise<PatchRecord[]> {
  const patches = await mockKitchenApis(page);
  await page.goto("/login");
  await page.evaluate(() => window.sessionStorage.setItem("tabletap.token", "mock-token"));
  await page.goto("/restaurant/kitchen");
  return patches;
}

const card = (page: Page, number: number) =>
  page.locator("article", { hasText: `#${number}` });

test.describe("Phase 7B kitchen UI correctness (mocked)", () => {
  test("cancelled item is labelled Cancelled and struck through; active item unchanged", async ({ page }) => {
    await gotoKitchen(page);

    const orderCard = card(page, 501);
    await expect(orderCard).toBeVisible();

    // Active item renders normally (no badge, no strikethrough).
    const burger = orderCard.locator("li", { hasText: "Burger" });
    await expect(burger.getByText("Burger")).toBeVisible();
    await expect(burger.getByText("x2")).toBeVisible();
    await expect(burger.getByText("Cancelled")).toHaveCount(0);
    await expect(burger.locator("span", { hasText: "Burger" }).first()).not.toHaveClass(/line-through/);

    // Cancelled item keeps its quantity but is clearly NOT active work:
    // struck through, muted, and badged "Cancelled".
    const fries = orderCard.locator("li", { hasText: "Fries" });
    await expect(fries.getByText("Cancelled")).toBeVisible();
    await expect(fries.getByText("x1")).toBeVisible();
    await expect(fries.locator("span", { hasText: "Fries" }).first()).toHaveClass(/line-through/);
  });

  test("payment selection on one Served card does not affect another", async ({ page }) => {
    await gotoKitchen(page);

    const a = card(page, 801);
    const b = card(page, 802);
    await expect(a.getByLabel("Payment method")).toBeVisible();
    await expect(b.getByLabel("Payment method")).toBeVisible();

    await a.getByLabel("Payment method").selectOption("Cash");
    expect(await a.getByLabel("Payment method").inputValue()).toBe("Cash");
    expect(await b.getByLabel("Payment method").inputValue()).toBe("");

    await b.getByLabel("Payment method").selectOption("UPI");
    expect(await b.getByLabel("Payment method").inputValue()).toBe("UPI");
    expect(await a.getByLabel("Payment method").inputValue()).toBe("Cash");

    await a.getByLabel("Payment status").selectOption("Unpaid");
    expect(await a.getByLabel("Payment status").inputValue()).toBe("Unpaid");
    // B untouched: its status select still shows the default first option.
    expect(await b.getByLabel("Payment status").inputValue()).toBe("Paid");
  });

  test("completing order A clears only A's selection; B's survives and payloads carry per-order payment", async ({ page }) => {
    const patches = await gotoKitchen(page);

    const a = card(page, 801);
    const b = card(page, 802);
    await a.getByLabel("Payment method").selectOption("Cash");
    await a.getByLabel("Payment status").selectOption("Unpaid");
    await b.getByLabel("Payment method").selectOption("UPI");
    await b.getByLabel("Payment status").selectOption("Paid");

    const servedCol = page.locator('section[aria-label="Served orders"]');
    const completedCol = page.locator('section[aria-label="Completed orders"]');

    await a.getByRole("button", { name: /move to completed/i }).click();
    await expect(servedCol.locator("article", { hasText: "#801" })).toHaveCount(0);
    await expect(completedCol.locator("article", { hasText: "#801" })).toBeVisible();
    await expect(card(page, 802).getByLabel("Payment method")).toHaveValue("UPI");
    await expect(card(page, 802).getByLabel("Payment status")).toHaveValue("Paid");

    const patchA = patches.find((p) => p.id === "order-801");
    expect(patchA?.body).toMatchObject({ status: "Completed", paymentMethod: "Cash", paymentStatus: "Unpaid" });

    await card(page, 802).getByRole("button", { name: /move to completed/i }).click();
    await expect(servedCol.locator("article", { hasText: "#802" })).toHaveCount(0);
    const patchB = patches.find((p) => p.id === "order-802");
    expect(patchB?.body).toMatchObject({ status: "Completed", paymentMethod: "UPI", paymentStatus: "Paid" });
  });

  test("column refetch (Ready→Served) does not scramble other cards' payment selections", async ({ page }) => {
    await gotoKitchen(page);

    const a = card(page, 801);
    const b = card(page, 802);
    await a.getByLabel("Payment method").selectOption("Card");
    await b.getByLabel("Payment method").selectOption("Online");

    // Advancing the Ready order forces source+destination refetches,
    // including the Served column holding A and B.
    await card(page, 701).getByRole("button", { name: /move to served/i }).click();
    await expect(card(page, 701)).toBeVisible();
    await expect(card(page, 701).getByLabel("Payment method")).toBeVisible();

    // A and B kept their own selections; the newly-arrived card starts empty
    // and selecting on it does not disturb them.
    await expect(a.getByLabel("Payment method")).toHaveValue("Card");
    await expect(b.getByLabel("Payment method")).toHaveValue("Online");
    await expect(card(page, 701).getByLabel("Payment method")).toHaveValue("");

    await card(page, 701).getByLabel("Payment method").selectOption("Cash");
    await expect(a.getByLabel("Payment method")).toHaveValue("Card");
    await expect(b.getByLabel("Payment method")).toHaveValue("Online");
  });
});
