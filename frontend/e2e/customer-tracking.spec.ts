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

async function mockPublicApis(page: Page, opts: { trackStatus?: number } = {}) {
  await page.route("**/api/public/qr/*/menu", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MENU_BODY),
    });
  });
  await page.route("**/api/public/qr/*/orders", async (route) => {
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
      body: JSON.stringify({ success: true, message: "ok", data: ORDER_DETAILS }),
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

