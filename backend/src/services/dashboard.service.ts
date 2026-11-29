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
 *   - total orders today (orders *placed* today, excluding cancelled)
 *   - pending orders (currently open: status in {New, Preparing, Ready,
 *     Served} — counts in-flight work, not just today)
 *   - completed orders today (status = Completed, completedAt today)
 *   - today's sales (sum of totals on orders *completed* today, i.e.
 *     realized revenue — pending orders are not counted as revenue)
 *   - the 5 most recent orders (with items)
 *   - the top 5 menu items by quantity sold across all time
 *
 * All queries are scoped to the caller's restaurant and read straight from
 * the database — there is no mock / hardcoded data. The numbers are
 * recomputed on every request, so flipping an order to COMPLETED (which
 * sets completedAt) immediately moves it from the pending bucket into
 * completed + today's sales.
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

// Start of "today" in the *server's local* timezone, matching how the
// rest of the app stamps time. Order.placedAt and order.completedAt are
// written as `new Date()` (i.e. "now" in the server's local wall-clock), so
// the day boundary must use the same local clock — otherwise a deployment
// in a non-UTC timezone would disagree about which orders are "today"
// (e.g. an IST server at 00:30 local would write a completedAt instant that
// is still on the previous UTC day). This keeps Total Orders / Completed /
// Sales consistent with each other and with the user's wall-clock "today".
const TODAY_START = (): Date => {
  const now = new Date();
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
};

const PENDING_STATUSES: string[] = ["New", "Preparing", "Ready", "Served"];

export async function getDashboard(restaurantId: string): Promise<DashboardData> {
  const todayStart = TODAY_START();

  // Total orders placed today (excluding cancelled) — "how many orders came
  // in today". Driven purely by placedAt, so an order still in the pipeline
  // is counted here as a new arrival.
  const totalOrdersToday = await prisma.order.count({
    where: {
      restaurantId,
      placedAt: { gte: todayStart },
      status: { not: "Cancelled" },
    },
  });

  // Completed today: orders that reached COMPLETED with completedAt on or
  // after the start of today. This is the authoritative "completed today"
  // count and the only bucket that contributes to revenue, so realized sales
  // never include in-flight / pending orders.
  const completedToday = await prisma.order.findMany({
    where: {
      restaurantId,
      status: "Completed",
      completedAt: { gte: todayStart },
    },
    select: { total: true },
  });
  const completedOrdersToday = completedToday.length;
  const totalRevenue = completedToday.reduce((sum, o) => sum + o.total, 0);

  // Pending orders: currently open across all time (not just today) — how
  // much work is still in the kitchen right now.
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
