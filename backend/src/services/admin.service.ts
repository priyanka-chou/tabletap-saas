import { prisma } from "../config/prisma.js";
import type { Restaurant, Subscription, Plan } from "../generated/prisma/client.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";

/**
 * Admin service — read/write operations the super admin panel uses.
 *
 * This module is scoped to a *single* super admin (identified by
 * `ADMIN_EMAIL` in the environment; see the `requireSuperAdmin`
 * middleware) and intentionally does NOT take a restaurantId: every query
 * is platform-wide, by design. It is *not* meant to be called from the
 * owner-facing routes.
 *
 * The panel surfaces four concerns:
 *
 *   1. Registered restaurants (list + detail).
 *   2. Enable / suspend a restaurant (status flip + JWT status check in
 *      `authenticate.ts` block the suspended owner on the next request).
 *   3. Subscription status per restaurant (plan, status, start/end dates).
 *   4. Platform activity (counts of recent orders + subscriptions).
 */

export interface RestaurantAdminRow extends Restaurant {
  ownerName: string;
  ownerEmail: string;
  /** Effective subscription state (EXPIRED is derived, see the service). */
  subscription: (Subscription & { plan: Plan }) | null;
}

export interface PlatformActivity {
  restaurantCount: number;
  suspendedRestaurantCount: number;
  activeSubscriptionCount: number;
  expiredSubscriptionCount: number;
  /** Total orders placed across all restaurants, last 30 days. */
  recentOrders30d: number;
  /** Total revenue (sum of order.total, non-cancelled) across all restaurants, last 30 days. */
  recentRevenue30d: number;
}

// ─── Restaurants ───────────────────────────────────────────────────────────

/**
 * List every registered restaurant with its owner + subscription, newest
 * first. Used by the admin panel's main view.
 */
export async function listRestaurantsAdmin(): Promise<RestaurantAdminRow[]> {
  const restaurants = await restaurantRepository.listRestaurants();

  // Batch-load the owners + subscriptions in two extra queries so the
  // response is one round-trip per row, not N*3.
  const ownerIds = restaurants.map((r) => r.ownerId);
  const owners = await prisma.user.findMany({
    where: { id: { in: ownerIds } },
    select: { id: true, name: true, email: true },
  });
  const ownerById = new Map(owners.map((o) => [o.id, o]));

  const subs = await prisma.subscription.findMany({
    where: { restaurantId: { in: restaurants.map((r) => r.id) } },
    include: { plan: true },
  });
  const subByRestaurant = new Map(subs.map((s) => [s.restaurantId, s]));

  return restaurants.map((restaurant) => ({
    ...restaurant,
    ownerName: ownerById.get(restaurant.ownerId)?.name ?? "Unknown owner",
    ownerEmail: ownerById.get(restaurant.ownerId)?.email ?? "Unknown email",
    subscription: subByRestaurant.get(restaurant.id) ?? null,
  }));
}

/**
 * Fetch a single restaurant's admin view (including owner + subscription).
 * Throws 404 when the restaurant does not exist.
 */
export async function getRestaurantAdmin(
  id: string,
): Promise<RestaurantAdminRow> {
  const restaurant = await restaurantRepository.findRestaurantById(id);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  const owner = await prisma.user.findUnique({
    where: { id: restaurant.ownerId },
    select: { name: true, email: true },
  });
  const sub = await prisma.subscription.findUnique({
    where: { restaurantId: restaurant.id },
    include: { plan: true },
  });

  return {
    ...restaurant,
    ownerName: owner?.name ?? "Unknown owner",
    ownerEmail: owner?.email ?? "Unknown email",
    subscription: sub ?? null,
  };
}

// ─── Suspend / enable ────────────────────────────────────────────────────

/**
 * Flip a restaurant's status between "Active" and "Suspended".
 *
 * A suspended restaurant's owner is immediately blocked from the next
 * authenticated request (the `authenticate` middleware re-checks the
 * restaurant's status server-side). The owner cannot re-enable themselves
 * — only the super admin can.
 *
 * @throws AppError (404) when the restaurant does not exist.
 */
export async function setRestaurantStatus(
  id: string,
  status: "Active" | "Suspended",
): Promise<RestaurantAdminRow> {
  await restaurantRepository.updateRestaurantStatus(id, status);
  return getRestaurantAdmin(id);
}

// ─── Subscription monitoring ─────────────────────────────────────────────

/**
 * List every subscription with its plan, ordered by start date. Used by
 * the admin panel's "Subscriptions" view to spot expirations, cancelled
 * plans, and trial users who have not upgraded.
 */
export async function listSubscriptionsAdmin(): Promise<
  Array<Subscription & { plan: Plan; restaurant: Restaurant }>
> {
  return prisma.subscription.findMany({
    include: { plan: true, restaurant: true },
    orderBy: { startsAt: "asc" },
  });
}

// ─── Platform activity ───────────────────────────────────────────────────

/**
 * A single, cheap dashboard of platform-wide numbers for the admin panel:
 * how many restaurants are registered (active + suspended), the
 * subscription mix (active / expired), and a 30-day window of orders and
 * revenue so the operator can see if the platform is actually being used.
 *
 * All queries are read-only and use the existing Prisma indexes
 * (`restaurants`, `subscriptions`, `orders_restaurantId_placedAt`).
 */
export async function getPlatformActivity(): Promise<PlatformActivity> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    restaurantCount,
    suspendedCount,
    activeSubCount,
    expiredSubCount,
    recentOrderAgg,
  ] = await Promise.all([
    prisma.restaurant.count(),
    prisma.restaurant.count({ where: { status: "Suspended" } }),
    prisma.subscription.count({ where: { status: "ACTIVE" } }),
    prisma.subscription.count({ where: { status: "EXPIRED" } }),
    prisma.order.aggregate({
      where: {
        placedAt: { gte: thirtyDaysAgo },
        status: { not: "Cancelled" },
      },
      _count: { _all: true },
      _sum: { total: true },
    }),
  ]);

  return {
    restaurantCount,
    suspendedRestaurantCount: suspendedCount,
    activeSubscriptionCount: activeSubCount,
    expiredSubscriptionCount: expiredSubCount,
    recentOrders30d: recentOrderAgg._count._all,
    recentRevenue30d: recentOrderAgg._sum.total ?? 0,
  };
}
