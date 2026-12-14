import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * PHASE 13 — mocked unit tests for owner-order validation/pricing and
 * pagination normalization:
 *   1. Owner quantity caps (per-item 20, total 100) mirror the public path.
 *   2. A discount larger than the subtotal is rejected (400) instead of
 *      silently flooring the total to 0.
 *   3. A menuItemId that does not belong to the restaurant is rejected
 *      (404) before anything is persisted — client price/name for catalog
 *      lines are never trusted (DB-authoritative pricing; the happy path
 *      is covered live in phase13-concurrency.test.mjs).
 *   4. getOrdersPage normalizes page/pageSize defensively (NaN, negative,
 *      zero, oversized) so no caller can produce negative skips,
 *      division-by-zero totals, or unbounded pages.
 *
 * Prisma delegates are stubbed in-memory — no database or server needed.
 *
 * Run: npm run build && node --test test/phase13-validation-unit.test.mjs
 */

const { prisma } = await import("../dist/config/prisma.js");
const { validateCreateOrder } = await import(
  "../dist/validations/orders.validation.js"
);
const { createOrder, getOrdersPage } = await import(
  "../dist/services/orders.service.js"
);

const originals = {
  restaurantFindUnique: prisma.restaurant.findUnique,
  menuItemFindMany: prisma.menuItem.findMany,
  orderCount: prisma.order.count,
  orderFindMany: prisma.order.findMany,
};

afterEach(() => {
  prisma.restaurant.findUnique = originals.restaurantFindUnique;
  prisma.menuItem.findMany = originals.menuItemFindMany;
  prisma.order.count = originals.orderCount;
  prisma.order.findMany = originals.orderFindMany;
});

const KEY = "phase13-unit-key-0123456789abcdef";

function orderBody(items, extra = {}) {
  return { items, orderKey: KEY, ...extra };
}

// ── 1. Quantity caps ────────────────────────────────────────────────────────

test("validation: per-item quantity above 20 is rejected", () => {
  assert.throws(
    () =>
      validateCreateOrder(
        orderBody([{ name: "X", price: 10, quantity: 21 }]),
      ),
    (err) => err.status === 400 && /at most 20/.test(err.message),
  );
});

test("validation: total quantity above 100 is rejected; exactly at caps passes", () => {
  const over = Array.from({ length: 11 }, () => ({ name: "X", price: 10, quantity: 10 }));
  assert.throws(
    () => validateCreateOrder(orderBody(over)),
    (err) => err.status === 400 && /Total order quantity/.test(err.message),
  );

  const atCaps = [
    { name: "X", price: 10, quantity: 20 },
    { name: "Y", price: 10, quantity: 20 },
    { name: "Z", price: 10, quantity: 20 },
    { name: "W", price: 10, quantity: 20 },
    { name: "V", price: 10, quantity: 20 },
  ];
  const ok = validateCreateOrder(orderBody(atCaps));
  assert.equal(ok.items.length, 5);
});

// ── 2/3. Pricing + discount (service, stubbed Prisma) ───────────────────────

function stubRestaurant() {
  prisma.restaurant.findUnique = async () => ({
    id: "rest-1",
    settings: { taxRate: 0.1 },
  });
}

test("pricing: discount exceeding the subtotal is rejected (400)", async () => {
  stubRestaurant();
  prisma.menuItem.findMany = async () => [];
  await assert.rejects(
    createOrder("rest-1", {
      items: [{ name: "Manual", price: 100, quantity: 1 }],
      discount: 101,
      orderKey: KEY,
    }),
    (err) => err.status === 400 && /Discount cannot exceed/.test(err.message),
  );
});

test("pricing: foreign/unknown menuItemId is rejected (404) before persistence", async () => {
  stubRestaurant();
  prisma.menuItem.findMany = async () => []; // nothing owned by rest-1
  await assert.rejects(
    createOrder("rest-1", {
      items: [{ name: "Forged", price: 1, quantity: 1, menuItemId: "foreign-1" }],
      orderKey: KEY,
    }),
    (err) => err.status === 404 && /Menu item foreign-1 not found/.test(err.message),
  );
});

// ── 4. Pagination normalization ─────────────────────────────────────────────

function stubPageQuery() {
  const captured = {};
  prisma.order.count = async (args) => {
    captured.count = args;
    return 0;
  };
  prisma.order.findMany = async (args) => {
    captured.findMany = args;
    return [];
  };
  return captured;
}

test("pagination: negative/NaN page and oversized pageSize are normalized", async () => {
  const captured = stubPageQuery();

  const r1 = await getOrdersPage("rest-1", { page: -3, pageSize: 9999 });
  assert.equal(r1.pagination.page, 1);
  assert.equal(r1.pagination.pageSize, 100);
  assert.equal(captured.findMany.skip, 0);
  assert.equal(captured.findMany.take, 100);

  const r2 = await getOrdersPage("rest-1", { page: NaN, pageSize: 0 });
  assert.equal(r2.pagination.page, 1);
  assert.equal(r2.pagination.pageSize, 1);
  assert.equal(r2.pagination.totalPages, 1);

  const r3 = await getOrdersPage("rest-1", { page: 2.7, pageSize: 10.9 });
  assert.equal(r3.pagination.page, 2);
  assert.equal(r3.pagination.pageSize, 10);
  assert.equal(captured.findMany.skip, 10);
});
