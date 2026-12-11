import { test, expect, type Page } from "@playwright/test";

/**
 * Customer order-tracking persistence — fully mocked at the network layer.
 *
 * No real orders are created: the public menu / order-create / tracking
 * APIs are intercepted and fulfilled with canned responses. The regression
 * under test: the tracking token used to live only in React state on the
 * menu page, so pressing Back from tracking (or refreshing the menu) lost
 * the only link back to the order. The token is now persisted per QR code
 * in localStorage.
 */

const QR = "test-qr-token";
const TOKEN_A = "a".repeat(43);
const TOKEN_B = "b".repeat(43);
const TOKEN_OTHER = "c".repeat(43);
const TOKEN_DEAD = "d".repeat(43);
const STORAGE_KEY = "tabletap:customer-order-tracking:v1";

const MENU_BODY = {
  success: true,
  message: "ok",
  data: {
    restaurant: {
      id: "rest-test",
      name: "Testaurant",
      slug: "testaurant",
      address: null,
      phone: null,
      logoUrl: null,
      settings: null,
      operatingHours: null,
    },
    tableNumber: 1,
    items: [
      {
        id: "item-1",
        name: "Test Burger",
        description: "Mocked",
        price: 100,
        imageUrl: "",
        category: "Mains",
      },
    ],
  },
};

const ORDER_DETAILS = {
  number: 7,
  status: "New",
  tableNumber: 1,
  subtotal: 100,
  tax: 0,
  discount: 0,
  total: 100,
  placedAt: new Date().toISOString(),
  items: [{ id: "item-1", name: "Test Burger", quantity: 1, price: 100, status: "Active" }],
};

interface MockOpts {
  /** HTTP status for the track endpoint (404 = unknown token scenario). */
  trackStatus?: number;
  /** Order status reported by tracking (mutable via cancellation). */
  trackedStatus?: string;
  /** Menu items served by the mocked menu (defaults to MENU_BODY's). */
  items?: Array<Record<string, unknown>>;
  /** Restaurant taxRate in the mocked menu payload (e.g. 0.1 = 10%). */
  taxRate?: number;
  /** Number of order-create attempts to fail with 500 before succeeding. */
  failOrdersRemaining?: { value: number };
  /** Cancellation endpoint behavior capture. */
  cancel?: { status?: number; seenToken?: string };
  /** Line items served by tracking/cancel-item (default: ORDER_DETAILS'). */
  trackItems?: Array<Record<string, unknown>>;
  /** Tax rate the mocked detail totals are computed with. */
  detailTaxRate?: number;
  /** Item-cancellation endpoint behavior capture. */
  cancelItem?: { status?: number; seen: Array<{ token?: string; itemId?: string }> };
}

async function mockPublicApis(page: Page, opts: MockOpts = {}) {
  let currentStatus = opts.trackedStatus ?? "New";
  const itemState = (opts.trackItems ?? ORDER_DETAILS.items).map((i) => ({ ...i }));
  const detailTotals = () => {
    const subtotal = itemState
      .filter((i) => i.status !== "Cancelled")
      .reduce((sum, i) => sum + Number(i.price) * Number(i.quantity), 0);
    const tax = Math.round(subtotal * (opts.detailTaxRate ?? 0));
    return { subtotal, tax, total: subtotal + tax };
  };
  const detailsNow = () => ({
    ...ORDER_DETAILS,
    status: currentStatus,
    items: itemState,
    ...detailTotals(),
  });
  const menuBody = {
    ...MENU_BODY,
    data: {
      ...MENU_BODY.data,
      restaurant: {
        ...MENU_BODY.data.restaurant,
        settings: opts.taxRate != null ? { taxRate: opts.taxRate } : null,
      },
      items: opts.items ?? MENU_BODY.data.items,
    },
  };
  await page.route("**/api/public/qr/*/menu", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(menuBody),
    });
  });
  await page.route("**/api/public/qr/*/orders", async (route) => {
    if (opts.failOrdersRemaining && opts.failOrdersRemaining.value > 0) {
      opts.failOrdersRemaining.value -= 1;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ success: false, message: "Kitchen unavailable" }),
      });
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        message: "Order created",
        data: { ...ORDER_DETAILS, trackingToken: TOKEN_A },
      }),
    });
  });
  await page.route("**/api/public/orders/track", async (route) => {
    if (opts.trackStatus === 404) {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ success: false, message: "Order not found" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, message: "ok", data: detailsNow() }),
    });
  });
  await page.route("**/api/public/orders/cancel-item", async (route) => {
    let body: { token?: string; itemId?: string } = {};
    try {
      body = route.request().postDataJSON() as { token?: string; itemId?: string };
    } catch {
      body = {};
    }
    opts.cancelItem?.seen.push({ token: body.token, itemId: body.itemId });
    if (opts.cancelItem?.status === 409) {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          success: false,
          message: "This order can no longer be cancelled.",
        }),
      });
      return;
    }
    const target = itemState.find((i) => i.id === body.itemId);
    if (target) target.status = "Cancelled";
    if (itemState.every((i) => i.status === "Cancelled")) currentStatus = "Cancelled";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        message: "Item cancelled successfully",
        data: detailsNow(),
      }),
    });
  });
  await page.route("**/api/public/orders/cancel", async (route) => {
    if (opts.cancel) {
      try {
        opts.cancel.seenToken = (route.request().postDataJSON() as { token?: string }).token;
      } catch {
        opts.cancel.seenToken = undefined;
      }
    }
    if (opts.cancel?.status === 409) {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          success: false,
          message: "This order can no longer be cancelled.",
        }),
      });
      return;
    }
    currentStatus = "Cancelled";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        message: "Order cancelled successfully",
        data: { ...ORDER_DETAILS, status: "Cancelled" },
      }),
    });
  });
}

async function seedStorage(page: Page, store: Record<string, unknown>) {
  await page.evaluate(
    ([key, value]) => window.localStorage.setItem(key, JSON.stringify(value)),
    [STORAGE_KEY, store] as const,
  );
}

async function readStorage(page: Page) {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, Array<Record<string, unknown>>>) : {};
  }, STORAGE_KEY);
}

const trackLink = (page: Page) =>
  page.getByRole("link", { name: /track your order/i });

test("placed order tracking survives Back navigation and refresh", async ({ page }) => {
  await mockPublicApis(page);

  // Place an order (mocked creation returns TOKEN_A).
  await page.goto(`/customer/menu?table=${QR}`);
  await page.getByRole("button", { name: /add test burger to cart/i }).click();
  await page.getByRole("button", { name: /place order/i }).click();
  await expect(trackLink(page)).toBeVisible();
  await expect(trackLink(page)).toHaveAttribute("href", `/customer/order/${TOKEN_A}`);

  // The tracking record was persisted against this QR code.
  const stored = await readStorage(page);
  expect(stored[QR]).toHaveLength(1);
  expect(stored[QR][0].trackingToken).toBe(TOKEN_A);
  expect(stored[QR][0].number).toBe(7);

  // Open tracking, then refresh the tracking page itself.
  await trackLink(page).click();
  await expect(page.getByRole("heading", { name: "#7" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "#7" })).toBeVisible();

  // Browser Back returns to the menu — the Track link must still be there…
  await page.goBack();
  await expect(trackLink(page)).toBeVisible();
  await expect(trackLink(page)).toHaveAttribute("href", `/customer/order/${TOKEN_A}`);

  // …and after refreshing the menu, and clicking through again.
  await page.reload();
  await expect(trackLink(page)).toBeVisible();
  await trackLink(page).click();
  await expect(page.getByRole("heading", { name: "#7" })).toBeVisible();
});

test("menu links to the latest stored order per QR and preserves other records", async ({ page }) => {
  await mockPublicApis(page);
  await page.goto("/login");
  await seedStorage(page, {
    [QR]: [
      { trackingToken: TOKEN_A, number: 7, tableNumber: 1, placedAt: 1 },
      { trackingToken: TOKEN_B, number: 8, tableNumber: 1, placedAt: 2 },
    ],
    "other-qr": [{ trackingToken: TOKEN_OTHER, number: 9, tableNumber: 3, placedAt: 3 }],
  });

  await page.goto(`/customer/menu?table=${QR}`);
  await expect(trackLink(page)).toHaveAttribute("href", `/customer/order/${TOKEN_B}`);

  // Both records for this QR (and the other QR's record) remain stored.
  const stored = await readStorage(page);
  expect(stored[QR]).toHaveLength(2);
  expect(stored["other-qr"]).toHaveLength(1);
});

test("malformed stored token is never shown as a tracking link", async ({ page }) => {
  await mockPublicApis(page);
  await page.goto("/login");
  await seedStorage(page, {
    [QR]: [{ trackingToken: "bad-token", number: 5, tableNumber: 1, placedAt: 1 }],
  });

  await page.goto(`/customer/menu?table=${QR}`);
  await expect(page.getByText("Test Burger")).toBeVisible();
  await expect(trackLink(page)).toHaveCount(0);
});

test("invalid tracking token shows a safe error and prunes only that record", async ({ page }) => {
  await mockPublicApis(page, { trackStatus: 404 });
  await page.goto("/login");
  await seedStorage(page, {
    [QR]: [{ trackingToken: TOKEN_DEAD, number: 11, tableNumber: 1, placedAt: 1 }],
    "other-qr": [{ trackingToken: TOKEN_OTHER, number: 9, tableNumber: 3, placedAt: 3 }],
  });

  await page.goto(`/customer/order/${TOKEN_DEAD}`);
  await expect(page.getByText(/tracking link not valid/i)).toBeVisible();

  // The dead token's record is gone; the unrelated record survives.
  const stored = await readStorage(page);
  expect(stored[QR] ?? []).toHaveLength(0);
  expect(stored["other-qr"]).toHaveLength(1);
});

// ── Cart ─────────────────────────────────────────────────────────────────────

const TWO_ITEMS = [
  { id: "item-1", name: "Test Burger", description: "Mocked", price: 100, imageUrl: "", category: "Mains" },
  { id: "item-2", name: "Test Fries", description: "Mocked", price: 50, imageUrl: "", category: "Sides" },
];

test("cart: quantities, totals, remove, refresh persistence, failure preserves, success clears", async ({ page }) => {
  const failOrdersRemaining = { value: 1 };
  await mockPublicApis(page, { items: TWO_ITEMS, taxRate: 0.1, failOrdersRemaining });
  await page.goto(`/customer/menu?table=${QR}`);

  const cart = page.locator("#cart-summary");
  await expect(cart.getByText("Your cart is empty")).toBeVisible();
  await expect(cart.getByRole("button", { name: /place order/i })).toBeDisabled();

  // Add 2 burgers + 1 fries → subtotal 250, tax 25 (10%), total 275.
  await page.getByRole("button", { name: /add test burger to cart/i }).click();
  await cart.getByRole("button", { name: /increase test burger quantity/i }).click();
  await page.getByRole("button", { name: /add test fries to cart/i }).click();
  await expect(cart.getByText(/3 items/)).toBeVisible();
  await expect(cart.getByText("Taxes & fees (10%)")).toBeVisible();
  await expect(cart.getByText(/250/)).toBeVisible();
  await expect(cart.getByText(/275/)).toBeVisible();

  // Decrease fries to zero removes its line; totals drop to 200/20/220.
  await cart.getByRole("button", { name: /decrease test fries quantity/i }).click();
  await expect(cart.getByText("Test Fries")).toHaveCount(0);
  await expect(cart.getByText(/220/)).toBeVisible();

  // Re-add fries, then refresh: the cart (persisted per QR) is restored.
  await page.getByRole("button", { name: /add test fries to cart/i }).click();
  await page.reload();
  await expect(page.locator("#cart-summary").getByText(/3 items/)).toBeVisible();
  await expect(page.locator("#cart-summary").getByText(/275/)).toBeVisible();

  // Failed checkout preserves the cart for retry.
  await page.locator("#cart-summary").getByRole("button", { name: /place order/i }).click();
  await expect(page.getByText(/kitchen unavailable/i)).toBeVisible();
  await expect(page.locator("#cart-summary").getByText(/3 items/)).toBeVisible();

  // Explicit per-item remove, then re-add for the successful checkout.
  await page.locator("#cart-summary").getByRole("button", { name: /remove test fries from cart/i }).click();
  await expect(page.locator("#cart-summary").getByText("Test Fries")).toHaveCount(0);
  await page.getByRole("button", { name: /add test fries to cart/i }).click();

  // Successful checkout clears the cart (state + storage) and offers tracking.
  await page.locator("#cart-summary").getByRole("button", { name: /place order/i }).click();
  await expect(trackLink(page)).toBeVisible();
  await expect(page.locator("#cart-summary").getByText("Your cart is empty")).toBeVisible();
  const cartStore = await page.evaluate(() => {
    const raw = window.localStorage.getItem("tabletap:customer-cart:v1");
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  });
  expect(cartStore[QR]).toBeUndefined();
});

test("cart: mobile View cart drawer reviews items and totals before ordering", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockPublicApis(page, { items: TWO_ITEMS, taxRate: 0.1 });
  await page.goto(`/customer/menu?table=${QR}`);

  await page.getByRole("button", { name: /add test burger to cart/i }).click();
  await page.getByRole("button", { name: /view cart/i }).click();

  const drawerCart = page.locator("#cart-summary:visible");
  await expect(drawerCart.getByText("Test Burger")).toBeVisible();
  await expect(drawerCart.getByText(/110/)).toBeVisible(); // 100 + 10% tax

  await page.getByRole("button", { name: "Close cart" }).last().click();
  await expect(page.getByRole("button", { name: /place order/i }).first()).toBeVisible();
});

// ── Cancellation ─────────────────────────────────────────────────────────────

test("cancellation: New order can be confirmed and cancelled", async ({ page }) => {
  const cancelCapture: { status?: number; seenToken?: string } = {};
  await mockPublicApis(page, { cancel: cancelCapture });

  await page.goto(`/customer/order/${TOKEN_A}`);
  await expect(page.getByRole("heading", { name: "#7" })).toBeVisible();

  await page.getByRole("button", { name: "Cancel Order" }).click();
  await expect(page.getByText(/cancel this order\?/i)).toBeVisible();
  // Backing out keeps the order.
  await page.getByRole("button", { name: "Keep order" }).click();
  await expect(page.getByRole("button", { name: "Cancel Order" })).toBeVisible();

  await page.getByRole("button", { name: "Cancel Order" }).click();
  await page.getByRole("button", { name: /yes, cancel order/i }).click();

  await expect(page.getByText(/cancelled successfully/i)).toBeVisible();
  await expect(page.getByText("Cancelled").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel Order" })).toHaveCount(0);
  expect(cancelCapture.seenToken).toBe(TOKEN_A);
});

test("cancellation: Preparing order shows no cancel button", async ({ page }) => {
  await mockPublicApis(page, { trackedStatus: "Preparing" });

  await page.goto(`/customer/order/${TOKEN_A}`);
  await expect(page.getByText("Preparing").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel Order" })).toHaveCount(0);
});

test("cancellation: backend 409 surfaces its message and keeps the order", async ({ page }) => {
  await mockPublicApis(page, { cancel: { status: 409 } });

  await page.goto(`/customer/order/${TOKEN_A}`);
  await page.getByRole("button", { name: "Cancel Order" }).click();
  await page.getByRole("button", { name: /yes, cancel order/i }).click();

  await expect(page.getByText(/can no longer be cancelled/i)).toBeVisible();
  await expect(page.getByRole("heading", { name: "#7" })).toBeVisible();
});

// ── Individual item cancellation ─────────────────────────────────────────────

const TRACK_ITEMS = [
  { id: "item-1", name: "Test Burger", quantity: 1, price: 100, status: "Active" },
  { id: "item-2", name: "Test Fries", quantity: 2, price: 50, status: "Active" },
];

test("item cancellation: one item keeps others+totals, last item cancels parent order", async ({ page }) => {
  const cancelItemCapture: { status?: number; seen: Array<{ token?: string; itemId?: string }> } =
    { seen: [] };
  await mockPublicApis(page, { trackItems: TRACK_ITEMS, detailTaxRate: 0.1, cancelItem: cancelItemCapture });

  await page.goto(`/customer/order/${TOKEN_A}`);
  await expect(page.getByRole("heading", { name: "#7" })).toBeVisible();
  // Initial totals: subtotal 200, tax 20, total 220.
  await expect(page.getByText(/220/)).toBeVisible();

  // Cancel the burger with confirmation (back out once first).
  await page.getByRole("button", { name: "Cancel Test Burger" }).click();
  await page.getByRole("button", { name: "Keep item" }).click();
  await page.getByRole("button", { name: "Cancel Test Burger" }).click();
  await page.getByRole("button", { name: /yes, cancel item/i }).click();

  await expect(page.getByText(/test burger cancelled successfully/i)).toBeVisible();
  await expect(page.getByText("Cancelled").first()).toBeVisible();
  // Fries remain active and cancellable; burger's button is gone.
  await expect(page.getByRole("button", { name: "Cancel Test Fries" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel Test Burger" })).toHaveCount(0);
  // Totals recomputed from remaining items: 100 + 10 tax = 110.
  await expect(page.getByText(/110/)).toBeVisible();

  // Cancel the last active item -> parent order becomes Cancelled.
  await page.getByRole("button", { name: "Cancel Test Fries" }).click();
  await page.getByRole("button", { name: /yes, cancel item/i }).click();
  await expect(page.getByText(/test fries cancelled successfully/i)).toBeVisible();
  await expect(page.getByText("Order cancelled")).toBeVisible();
  await expect(page.getByRole("button", { name: /^cancel /i })).toHaveCount(0);

  expect(cancelItemCapture.seen).toEqual([
    { token: TOKEN_A, itemId: "item-1" },
    { token: TOKEN_A, itemId: "item-2" },
  ]);
});

test("item cancellation: none offered once Preparing, nor for already-cancelled items", async ({ page }) => {
  await mockPublicApis(page, {
    trackedStatus: "Preparing",
    trackItems: [
      { id: "item-1", name: "Test Burger", quantity: 1, price: 100, status: "Cancelled" },
      { id: "item-2", name: "Test Fries", quantity: 2, price: 50, status: "Active" },
    ],
    detailTaxRate: 0.1,
  });

  await page.goto(`/customer/order/${TOKEN_A}`);
  await expect(page.getByRole("button", { name: /^cancel test /i })).toHaveCount(0);
});

test("item cancellation: already-cancelled item shows no button while active siblings do", async ({ page }) => {
  await mockPublicApis(page, {
    trackItems: [
      { id: "item-1", name: "Test Burger", quantity: 1, price: 100, status: "Cancelled" },
      { id: "item-2", name: "Test Fries", quantity: 2, price: 50, status: "Active" },
    ],
    detailTaxRate: 0.1,
  });

  await page.goto(`/customer/order/${TOKEN_A}`);
  await expect(page.getByRole("button", { name: "Cancel Test Burger" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel Test Fries" })).toBeVisible();
});

test("item cancellation: backend 409 surfaces its message and keeps the item active", async ({ page }) => {
  const cancelItemCapture: { status?: number; seen: Array<{ token?: string; itemId?: string }> } =
    { status: 409, seen: [] };
  await mockPublicApis(page, { trackItems: TRACK_ITEMS, detailTaxRate: 0.1, cancelItem: cancelItemCapture });

  await page.goto(`/customer/order/${TOKEN_A}`);
  await page.getByRole("button", { name: "Cancel Test Burger" }).click();
  await page.getByRole("button", { name: /yes, cancel item/i }).click();

  await expect(page.getByText(/can no longer be cancelled/i)).toBeVisible();
  await expect(page.getByRole("heading", { name: "#7" })).toBeVisible();
  expect(cancelItemCapture.seen).toEqual([{ token: TOKEN_A, itemId: "item-1" }]);
});
