import { prisma } from "../config/prisma.js";
import type {
  MenuItem,
  Order,
  Prisma,
  Restaurant,
  Staff,
  Table,
} from "../generated/prisma/client.js";

/**
 * Dashboard service — aggregated "at-a-glance" numbers for the owner.
 *
 * A single endpoint returns:
 *   - today's total revenue (sum of totals on orders placed today,
 *     excluding cancelled orders)
 *   - total orders today
 *   - pending orders (status in {New, Preparing, Ready, Served})
 *   - completed orders today (status = Completed, completedAt today)
 *   - the 5 most recent orders (with items)
 *   - the top 5 menu items by quantity sold across all time
 *
 * All queries are scoped to the caller's restaurant.
 */

export interface DashboardData {
  today: {
    totalOrders: number;
    completedOrders: number;
    pendingOrders: number;
    revenue: number;
  };
  recentOrders: Array<{
    id: string;
    number: number;
    status: string;
    total: number;
    placedAt: string;
    itemsSummary: string;
  }>;
  topItems: Array<{
    name: string;
    quantity: number;
  }>;
}

const TODAY_START = (): Date => {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
};

const PENDING_STATUSES: string[] = ["New", "Preparing", "Ready", "Served"];

export async function getDashboard(restaurantId: string): Promise<DashboardData> {
  const todayStart = TODAY_START();

  // Today's non-cancelled orders (revenue + total count).
  const todayOrders = await prisma.order.findMany({
    where: {
      restaurantId,
      placedAt: { gte: todayStart },
      status: { not: "Cancelled" },
    },
    select: { total: true, status: true, number: true },
  });

  const totalRevenue = todayOrders.reduce((sum, o) => sum + o.total, 0);
  const totalOrdersToday = todayOrders.length;
  const completedOrdersToday = todayOrders.filter(
    (o) => o.status === "Completed",
  ).length;

  // Pending orders: currently open across all time (not just today).
  const pendingOrders = await prisma.order.count({
    where: {
      restaurantId,
      status: { in: PENDING_STATUSES },
    },
  });

  // 5 most recent orders with item summaries.
  const recent = await prisma.order.findMany({
    where: { restaurantId },
    orderBy: { placedAt: "desc" },
    take: 5,
    include: { items: true },
  });

  // Top 5 menu items by quantity sold, all-time, for this restaurant.
  const topItemAgg = await prisma.orderItem.groupBy({
    by: ["name"],
    where: {
      order: {
        restaurantId,
        status: { not: "Cancelled" },
      },
    },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: 5,
  });

  return {
    today: {
      totalOrders: totalOrdersToday,
      completedOrders: completedOrdersToday,
      pendingOrders,
      revenue: totalRevenue,
    },
    recentOrders: recent.map((o) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      total: o.total,
      placedAt: o.placedAt.toISOString(),
      itemsSummary: o.items
        .map((item) => `${item.quantity}x ${item.name}`)
        .join(", "),
    })),
    topItems: topItemAgg.map((row) => ({
      name: row.name,
      quantity: row._sum.quantity ?? 0,
    })),
  };
}
