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
  topItems: Array<{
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
        placedAt: { gte: from, lte: to },
      },
    }),
  ]);

  const revenue = agg._sum.total ?? 0;
  const totalOrders = orderCount;
  const avgOrderValue = totalOrders > 0 ? Math.round(revenue / totalOrders) : 0;

  // Top 5 items by quantity in the range.
  const topItemRows = await prisma.orderItem.groupBy({
    by: ["name"],
    where: {
      order: {
        restaurantId,
        status: { not: "Cancelled" },
        placedAt: { gte: from, lte: to },
      },
    },
    _sum: { quantity: true, price: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: 5,
  });

  // Per-table usage: count orders per table in the range.
  const tableRows = await prisma.order.groupBy({
    by: ["tableId"],
    where: {
      restaurantId,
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
    topItems: topItemRows.map((row) => ({
      name: row.name,
      quantity: row._sum.quantity ?? 0,
      revenue: (row._sum.price ?? 0) * (row._sum.quantity ?? 0),
    })),
    tableUsage,
  };
}
