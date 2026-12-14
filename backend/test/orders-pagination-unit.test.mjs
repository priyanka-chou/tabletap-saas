import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * Mocked unit tests for the orders pagination used by the Kitchen board
 * (GET /api/orders?status=&page=&pageSize= -> getOrdersPage ->
 * OrderRepository.findPageByRestaurantId).
 *
 * The Prisma delegates are stubbed in-memory (restored after each test):
 * the kitchen's per-status columns rely on the repository filtering by
 * tenant + status, slicing with skip/take in the existing newest-first
 * order, and counting with the identical `where`. No database or server
 * is required.
 *
 * Run (from backend/):
 *
 *   npm run build && node --test test/orders-pagination-unit.test.mjs
 *
 * (or simply `npm run test:orders-pagination`, which builds first).
 */

const { prisma } = await import("../dist/config/prisma.js");
const { getOrdersPage } = await import("../dist/services/orders.service.js");

const originals = {
  orderCount: prisma.order.count,
  orderFindMany: prisma.order.findMany,
};

afterEach(() => {
  prisma.order.count = originals.orderCount;
  prisma.order.findMany = originals.orderFindMany;
});

function stubOrdersQuery({ total = 0, rows = [] } = {}) {
  const captured = {};
  prisma.order.count = async (args) => {
    captured.count = args;
    return total;
  };
  prisma.order.findMany = async (args) => {
    captured.findMany = args;
    return rows;
  };
  return captured;
}

test("paginated query is tenant+status scoped, sliced, and newest-first", async () => {
  const captured = stubOrdersQuery({ total: 25, rows: [{ id: "o1" }] });

  const result = await getOrdersPage("rest-1", { status: "New", page: 2, pageSize: 10 });

  assert.deepEqual(captured.count.where, { restaurantId: "rest-1", status: "New" });
  assert.deepEqual(captured.findMany.where, { restaurantId: "rest-1", status: "New" });
  assert.equal(captured.findMany.skip, 10, "page 2 / size 10 skips the first slice");
  assert.equal(captured.findMany.take, 10);
  // Newest-first with an id tiebreaker so page boundaries stay stable
  // when two orders share a placedAt instant (Phase 13).
  assert.deepEqual(captured.findMany.orderBy, [{ placedAt: "desc" }, { id: "desc" }], "newest-first sorting with stable tiebreaker");
  // The table relation is joined so the kitchen board can render the real
  // table number (intentional contract, added with the KDS table display).
  assert.deepEqual(captured.findMany.include, {
    items: true,
    table: { select: { id: true, number: true } },
  });

  assert.equal(result.pagination.total, 25);
  assert.equal(result.pagination.totalPages, 3);
  assert.equal(result.pagination.page, 2);
  assert.equal(result.pagination.pageSize, 10);
  assert.equal(result.orders.length, 1);
});

test("no status filter: where carries only the tenant scope", async () => {
  const captured = stubOrdersQuery({ total: 3, rows: [] });

  await getOrdersPage("rest-1", { page: 1, pageSize: 10 });

  assert.deepEqual(captured.findMany.where, { restaurantId: "rest-1" });
  assert.equal(captured.findMany.skip, 0);
});

test("empty result: totalPages floors at 1 (no page 0)", async () => {
  stubOrdersQuery({ total: 0, rows: [] });

  const result = await getOrdersPage("rest-1", { status: "Ready", page: 1, pageSize: 10 });

  assert.equal(result.pagination.total, 0);
  assert.equal(result.pagination.totalPages, 1);
  assert.deepEqual(result.orders, []);
});

test("exact multiple: totalPages is a whole number at the boundary", async () => {
  stubOrdersQuery({ total: 20, rows: [] });

  const result = await getOrdersPage("rest-1", { status: "New", page: 2, pageSize: 10 });

  assert.equal(result.pagination.totalPages, 2);
});
