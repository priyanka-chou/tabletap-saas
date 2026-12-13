import { prisma } from "../config/prisma.js";
import type { ReportsQuery } from "../validations/reports.validation.js";

/**
 * Reports service — date-range analytics for the owner.
 *
 * A single endpoint returns:
 *   - total revenue (non-cancelled orders in the range)
 *   - total order count
 *   - average order value
 *   - top 5 items by quantity in the range
 *   - per-table usage (count of orders per table in the range, as a
 *     percentage of the total orders in the range)
 *
 * All queries are scoped to the caller's restaurant.
 */

export interface ReportsData {
  range: { from: string; to: string };
  summary: {
    revenue: number;
    orders: number;
    avgOrderValue: number;
  };
  sales: {
    daily: Array<{ date: string; revenue: number; orders: number }>;
    weekly: Array<{ weekStart: string; revenue: number; orders: number }>;
    monthly: Array<{ month: string; revenue: number; orders: number }>;
  };
  topItems: Array<{
    name: string;
    quantity: number;
    revenue: number;
  }>;
  items: Array<{
    name: string;
    quantity: number;
    revenue: number;
  }>;
  tableUsage: Array<{
    tableNumber: number | null;
    tableId: string | null;
    orderCount: number;
    share: number; // 0..100
  }>;
}

export async function getReports(
  restaurantId: string,
  query: ReportsQuery,
): Promise<ReportsData> {
  const from = query.from;
  const to = query.to;

  // Summary: revenue + order count (excluding cancelled).
  const [agg, orderCount] = await Promise.all([
    prisma.order.aggregate({
      where: {
        restaurantId,
        status: { not: "Cancelled" },
        placedAt: { gte: from, lte: to },
      },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.order.count({
      where: {
        restaurantId,
        status: { not: "Cancelled" },
        placedAt: { gte: from, lte: to },
      },
    }),
  ]);

  const revenue = agg._sum.total ?? 0;
  const totalOrders = orderCount;
  const avgOrderValue = totalOrders > 0 ? Math.round(revenue / totalOrders) : 0;

  // Non-cancelled orders in range, used for all the grouped aggregations
  // below. We fetch just the fields we need to keep the working set small.
  const ordersInRange = await prisma.order.findMany({
    where: {
      restaurantId,
      status: { not: "Cancelled" },
      placedAt: { gte: from, lte: to },
    },
    select: {
      total: true,
      placedAt: true,
      items: { select: { name: true, quantity: true, price: true } },
    },
  });

  // ── Daily sales ─────────────────────────────────────────────────────
  const dayMs = 24 * 60 * 60 * 1000;
  const dailyMap = new Map<number, { revenue: number; orders: number }>();
  for (const o of ordersInRange) {
    const dayStart = startOfDay(o.placedAt);
    const key = dayStart.getTime();
    const entry = dailyMap.get(key) ?? { revenue: 0, orders: 0 };
    entry.revenue += o.total;
    entry.orders += 1;
    dailyMap.set(key, entry);
  }
  const daily: ReportsData["sales"]["daily"] = [];
  for (let t = startOfDay(from).getTime(); t <= to.getTime(); t += dayMs) {
    const entry = dailyMap.get(t);
    const d = new Date(t);
    daily.push({
      date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate(),
      ).padStart(2, "0")}`,
      revenue: entry?.revenue ?? 0,
      orders: entry?.orders ?? 0,
    });
  }

  // ── Weekly sales (grouped by Monday of the week) ──────────────────
  const weeklyMap = new Map<number, { revenue: number; orders: number }>();
  for (const o of ordersInRange) {
    const weekStart = startOfMonday(o.placedAt);
    const entry = weeklyMap.get(weekStart.getTime()) ?? { revenue: 0, orders: 0 };
    entry.revenue += o.total;
    entry.orders += 1;
    weeklyMap.set(weekStart.getTime(), entry);
  }
  const weekly: ReportsData["sales"]["weekly"] = [];
  for (const [weekStart, entry] of weeklyMap) {
    const d = new Date(weekStart);
    weekly.push({
      weekStart: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate(),
      ).padStart(2, "0")}`,
      revenue: entry.revenue,
      orders: entry.orders,
    });
  }
  weekly.sort((a, b) => a.weekStart.localeCompare(b.weekStart));

  // ── Monthly sales (grouped by YYYY-MM, local time) ─────────────────
  const monthlyMap = new Map<string, { revenue: number; orders: number }>();
  for (const o of ordersInRange) {
    const d = o.placedAt;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const entry = monthlyMap.get(key) ?? { revenue: 0, orders: 0 };
    entry.revenue += o.total;
    entry.orders += 1;
    monthlyMap.set(key, entry);
  }
  const monthly: ReportsData["sales"]["monthly"] = [];
  for (const [month, entry] of monthlyMap) {
    monthly.push({ month, revenue: entry.revenue, orders: entry.orders });
  }
  monthly.sort((a, b) => a.month.localeCompare(b.month));

  // ── Item-wise sales (top 5 + full list) ────────────────────────────
  // Aggregated in memory from the already-fetched in-range orders so each
  // line's revenue is price × quantity. (A Prisma groupBy _sum of price
  // multiplied by _sum of quantity overstates revenue whenever the same
  // item appears on more than one order line.)
  const itemAgg = new Map<string, { quantity: number; revenue: number }>();
  for (const o of ordersInRange) {
    for (const item of o.items) {
      const entry = itemAgg.get(item.name) ?? { quantity: 0, revenue: 0 };
      entry.quantity += item.quantity;
      entry.revenue += item.price * item.quantity;
      itemAgg.set(item.name, entry);
    }
  }
  const itemRows = [...itemAgg.entries()]
    .map(([name, v]) => ({ name, quantity: v.quantity, revenue: v.revenue }))
    .sort((a, b) => b.quantity - a.quantity);
  const topItemRows = itemRows.slice(0, 5);

  // Per-table usage: count orders per table in the range
  // (non-cancelled, consistent with the summary counts above).
  const tableRows = await prisma.order.groupBy({
    by: ["tableId"],
    where: {
      restaurantId,
      status: { not: "Cancelled" },
      placedAt: { gte: from, lte: to },
    },
    _count: { _all: true },
  });

  // Fetch the table numbers for the tableIds that appeared.
  const tableIds = tableRows
    .filter((row) => row.tableId !== null)
    .map((row) => row.tableId as string);

  const tableNumberMap = new Map<string, number>();
  if (tableIds.length > 0) {
    const tables = await prisma.table.findMany({
      where: { id: { in: tableIds } },
      select: { id: true, number: true },
    });
    for (const t of tables) {
      tableNumberMap.set(t.id, t.number);
    }
  }

  const tableUsage = tableRows.map((row) => {
    const tableId = row.tableId;
    const orderCountForTable = row._count._all;
    const share =
      totalOrders > 0
        ? Math.round((orderCountForTable / totalOrders) * 100)
        : 0;
    return {
      tableId: tableId ?? null,
      tableNumber: tableId ? (tableNumberMap.get(tableId) ?? null) : null,
      orderCount: orderCountForTable,
      share,
    };
  });

  return {
    range: { from: from.toISOString(), to: to.toISOString() },
    summary: {
      revenue,
      orders: totalOrders,
      avgOrderValue,
    },
    sales: { daily, weekly, monthly },
    topItems: topItemRows.map((row) => ({
      name: row.name,
      quantity: row.quantity,
      revenue: row.revenue,
    })),
    items: itemRows.map((row) => ({
      name: row.name,
      quantity: row.quantity,
      revenue: row.revenue,
    })),
    tableUsage,
  };
}

// ─── Date helpers (local wall-clock, consistent with dashboard) ───────

/** Start-of-day (local time) for a given instant. */
function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

/** Monday 00:00 (local time) of the week containing the given instant. */
function startOfMonday(d: Date): Date {
  const day = startOfDay(d);
  // JS getDay(): Sun=0, Mon=1, … Sat=6. Walk back to Monday.
  const offset = day.getDay() === 0 ? 6 : day.getDay() - 1;
  return new Date(day.getTime() - offset * 24 * 60 * 60 * 1000);
}
