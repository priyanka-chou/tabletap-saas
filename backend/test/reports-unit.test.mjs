import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * Regression tests for the Reports summary order count.
 *
 * Bug: `summary.orders` counted Cancelled orders (the count query lacked
 * the `status: { not: "Cancelled" }` filter that the revenue aggregate and
 * the daily/weekly/monthly series already had), which also skewed
 * `avgOrderValue`. Live repro (pre-fix): range=30 Days returned
 * orders=34 / revenue=11082 while the non-cancelled SQL count was 33.
 * The per-table usage groupBy had the same omission, inflating per-table
 * counts and their percentage shares; it is covered here too.
 *
 * These tests stub the Prisma delegates with an in-memory dataset and
 * apply each query's `where` clause the way Prisma/Postgres would, so if
 * the status filter is ever dropped again the fake count rises back to
 * include the Cancelled order and the assertions fail. No database, no
 * server, and no environment configuration are required.
 *
 * Run (from backend/):
 *
 *   npm run build && node --test test/reports-unit.test.mjs
 *
 * (or simply `npm run test:reports`, which builds first).
 */

const { prisma } = await import("../dist/config/prisma.js");
const { getReports } = await import("../dist/services/reports.service.js");

// ── Stubbing (restored after every test) ────────────────────────────────────

const originals = {
  orderCount: prisma.order.count,
  orderAggregate: prisma.order.aggregate,
  orderFindMany: prisma.order.findMany,
  orderGroupBy: prisma.order.groupBy,
  orderItemGroupBy: prisma.orderItem.groupBy,
  tableFindMany: prisma.table.findMany,
};

afterEach(() => {
  prisma.order.count = originals.orderCount;
  prisma.order.aggregate = originals.orderAggregate;
  prisma.order.findMany = originals.orderFindMany;
  prisma.order.groupBy = originals.orderGroupBy;
  prisma.orderItem.groupBy = originals.orderItemGroupBy;
  prisma.table.findMany = originals.tableFindMany;
});

// ── Fake Prisma over an in-memory order set ─────────────────────────────────

/** Apply the subset of Prisma `where` semantics getReports uses. */
function applyWhere(orders, where = {}) {
  return orders.filter((o) => {
    if (where.restaurantId !== undefined && o.restaurantId !== where.restaurantId) return false;
    if (where.status?.not !== undefined && o.status === where.status.not) return false;
    if (where.status?.in !== undefined && !where.status.in.includes(o.status)) return false;
    if (where.placedAt?.gte !== undefined && o.placedAt < where.placedAt.gte) return false;
    if (where.placedAt?.lte !== undefined && o.placedAt > where.placedAt.lte) return false;
    return true;
  });
}

function stubReportsDb(orders) {
  const captured = { countWhere: null, aggregateWhere: null, groupByWhere: null };
  prisma.order.count = async (args) => {
    captured.countWhere = args.where;
    return applyWhere(orders, args.where).length;
  };
  prisma.order.aggregate = async (args) => {
    captured.aggregateWhere = args.where;
    const rows = applyWhere(orders, args.where);
    return {
      _sum: { total: rows.reduce((sum, o) => sum + o.total, 0) },
      _count: { _all: rows.length },
    };
  };
  prisma.order.findMany = async (args) =>
    applyWhere(orders, args.where).map((o) => ({
      total: o.total,
      placedAt: o.placedAt,
      items: o.items,
    }));
  // Top-items section is not under test here.
  prisma.orderItem.groupBy = async () => [];
  // Per-table usage: group the where-filtered orders by tableId (first-seen order).
  prisma.order.groupBy = async (args) => {
    captured.groupByWhere = args.where;
    const byTable = new Map();
    for (const o of applyWhere(orders, args.where)) {
      byTable.set(o.tableId, (byTable.get(o.tableId) ?? 0) + 1);
    }
    return [...byTable.entries()].map(([tableId, n]) => ({
      tableId,
      _count: { _all: n },
    }));
  };
  prisma.table.findMany = async () => [{ id: "t1", number: 1 }];
  return captured;
}

// Local-time constructors so daily bucketing aligns with the service.
const RANGE = {
  from: new Date(2026, 11, 1, 0, 0, 0, 0),
  to: new Date(2026, 11, 3, 23, 59, 59, 999),
};

const ORDERS = [
  { restaurantId: "rest-1", status: "Completed", total: 100, placedAt: new Date(2026, 11, 1, 10, 0), tableId: "t1", items: [{ name: "A", quantity: 1, price: 100 }] },
  { restaurantId: "rest-1", status: "Preparing", total: 200, placedAt: new Date(2026, 11, 2, 11, 0), tableId: "t1", items: [{ name: "B", quantity: 2, price: 100 }] },
  // Cancelled inside the range — must be excluded from count, revenue, avg, and series.
  { restaurantId: "rest-1", status: "Cancelled", total: 999, placedAt: new Date(2026, 11, 2, 12, 0), tableId: "t1", items: [{ name: "C", quantity: 9, price: 111 }] },
  // Outside the range — excluded by date.
  { restaurantId: "rest-1", status: "Completed", total: 500, placedAt: new Date(2026, 10, 30, 10, 0), tableId: "t1", items: [] },
  // Another tenant — excluded by restaurantId.
  { restaurantId: "rest-2", status: "Completed", total: 777, placedAt: new Date(2026, 11, 1, 10, 0), tableId: "t9", items: [] },
];

// ── Regression test ──────────────────────────────────────────────────────────

test("summary excludes Cancelled orders from count, revenue, and avg; agrees with series", async () => {
  const captured = stubReportsDb(ORDERS);

  const data = await getReports("rest-1", RANGE);

  // The count query itself carries the Cancelled exclusion (the fix).
  assert.deepEqual(captured.countWhere.status, { not: "Cancelled" });
  assert.deepEqual(captured.aggregateWhere.status, { not: "Cancelled" });
  // ...and so does the per-table usage groupBy.
  assert.deepEqual(captured.groupByWhere.status, { not: "Cancelled" });

  // Revenue unchanged by the fix: still only non-cancelled in-range total.
  assert.equal(data.summary.revenue, 300);
  // Count excludes the Cancelled (999) order: 2, not 3.
  assert.equal(data.summary.orders, 2);
  // Avg uses the corrected count: 300 / 2 = 150 (buggy count gave 100).
  assert.equal(data.summary.avgOrderValue, 150);

  // Summary agrees with the daily/weekly/monthly series (all non-cancelled).
  const sumOrders = (rows) => rows.reduce((n, r) => n + r.orders, 0);
  const sumRevenue = (rows) => rows.reduce((n, r) => n + r.revenue, 0);
  assert.equal(sumOrders(data.sales.daily), data.summary.orders);
  assert.equal(sumRevenue(data.sales.daily), data.summary.revenue);
  assert.equal(sumOrders(data.sales.weekly), data.summary.orders);
  assert.equal(sumOrders(data.sales.monthly), data.summary.orders);

  // Per-table usage: both non-cancelled orders are on t1; the Cancelled
  // order on the same table must not inflate the count (would be 3) or
  // the share (would be 150% against the corrected summary total).
  assert.equal(data.tableUsage.length, 1);
  assert.equal(data.tableUsage[0].tableId, "t1");
  assert.equal(data.tableUsage[0].tableNumber, 1);
  assert.equal(data.tableUsage[0].orderCount, 2);
  assert.equal(data.tableUsage[0].share, 100);
  assert.equal(
    data.tableUsage.reduce((n, r) => n + r.orderCount, 0),
    data.summary.orders,
    "per-table counts must sum to the (non-cancelled) summary count",
  );
});

test("empty range yields zeroed summary (no NaN avg) and zeroed series", async () => {
  stubReportsDb([]);

  const data = await getReports("rest-1", RANGE);

  assert.equal(data.summary.revenue, 0);
  assert.equal(data.summary.orders, 0);
  assert.equal(data.summary.avgOrderValue, 0);
  assert.equal(data.sales.daily.length, 3, "Dec 1..3 inclusive");
  assert.ok(data.sales.daily.every((d) => d.orders === 0 && d.revenue === 0));
  assert.deepEqual(data.tableUsage, []);
  assert.ok(
    data.tableUsage.every((r) => Number.isFinite(r.share)),
    "no NaN/invalid percentages on empty results",
  );
});
