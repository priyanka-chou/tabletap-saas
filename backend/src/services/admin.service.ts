import { prisma } from "../config/prisma.js";
import type {
  Plan,
  PlanChangeRequest,
  PlanChangeRequestStatus,
  PlanKey,
  Restaurant,
  Subscription,
  SubscriptionStatus,
} from "../generated/prisma/client.js";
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
  /**
   * Whether super-admin access is configured on this deployment
   * (ADMIN_EMAIL set). Boolean only — the address itself is never exposed.
   */
  adminConfigured: boolean;
}

// ─── Restaurants ───────────────────────────────────────────────────────────

export interface PaginatedRestaurants {
  restaurants: RestaurantAdminRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/**
 * List registered restaurants with optional search, status filter, and
 * pagination, each row including owner + subscription.
 *
 * Filters are pushed to the DB via the repository; results are batched
 * (owners + subscriptions loaded in two extra queries, not N per row).
 *
 * @param filters.search - substring match on restaurant name or slug (case-insensitive)
 * @param filters.status - "Active" or "Suspended"
 * @param filters.page - 1-based page (default 1)
 * @param filters.limit - page size (default 20, max 100)
 */
export async function listRestaurantsAdmin(
  filters?: {
    search?: string;
    status?: "Active" | "Suspended";
    page?: number;
    limit?: number;
  },
): Promise<PaginatedRestaurants> {
  const page = Math.max(filters?.page ?? 1, 1);
  const limit = Math.min(Math.max(filters?.limit ?? 20, 1), 100);

  const { restaurants, total } = await restaurantRepository.listRestaurantsAdmin({
    search: filters?.search,
    status: filters?.status,
    page,
    limit,
  });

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

  return {
    restaurants: restaurants.map((restaurant) => ({
      ...restaurant,
      ownerName: ownerById.get(restaurant.ownerId)?.name ?? "Unknown owner",
      ownerEmail: ownerById.get(restaurant.ownerId)?.email ?? "Unknown email",
      subscription: subByRestaurant.get(restaurant.id) ?? null,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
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
  // Check existence first so a nonexistent id surfaces the clean
  // "Restaurant not found" 404 here, instead of the Prisma P2025 from the
  // update below being mapped to a generic "Record not found" upstream.
  const existing = await restaurantRepository.findRestaurantById(id);
  if (!existing) {
    throw new AppError("Restaurant not found", 404);
  }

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
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  // Subscription mix, using the same expiry rule as the owner-facing
  // stack (restaurant.service.getMySubscription / authenticate): a
  // subscription is expired when its stored status is EXPIRED/CANCELLED
  // *or* its endsAt is in the past. "Active" therefore means ACTIVE or
  // still-valid TRIALING with endsAt in the future (or null) — counting
  // only stored ACTIVE rows hid every valid trial (the dashboard showed
  // 0 active subscriptions despite a live FREE_TRIAL subscription).
  // The two wheres partition all subscriptions: no double counting.
  const activeSubWhere = {
    status: { in: ["ACTIVE", "TRIALING"] as SubscriptionStatus[] },
    OR: [{ endsAt: null }, { endsAt: { gte: now } }],
  };
  const expiredSubWhere = {
    OR: [
      { status: "EXPIRED" as SubscriptionStatus },
      { status: "CANCELLED" as SubscriptionStatus },
      { endsAt: { lt: now } },
    ],
  };

  const [
    restaurantCount,
    suspendedCount,
    activeSubCount,
    expiredSubCount,
    recentOrderAgg,
  ] = await Promise.all([
    prisma.restaurant.count(),
    prisma.restaurant.count({ where: { status: "Suspended" } }),
    prisma.subscription.count({ where: activeSubWhere }),
    prisma.subscription.count({ where: expiredSubWhere }),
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
    adminConfigured: Boolean(process.env.ADMIN_EMAIL?.trim()),
  };
}

// ─── Plan change requests (super-admin only) ────────────────────────────

// The set of plan keys accepted for manual activation. Keeping this as a
// runtime list lets us reject unknown keys with a 400 before Prisma sees an
// invalid DB enum value (which would otherwise surface as a 500).
const VALID_PLAN_KEYS = ["FREE_TRIAL", "BASIC", "PRO"];

/**
 * Resolve the subscription status and end date for a plan.
 *
 * - FREE_TRIAL → TRIALING, 14 days (or TRIAL_DAYS env).
 * - BASIC / PRO → ACTIVE, 30 days.
 */
function resolvePlanForActivation(planKey: string): {
  status: SubscriptionStatus;
  endsAt: Date;
} {
  const now = new Date();
  const isFree = planKey === "FREE_TRIAL";
  const trialDays = parseTrialDays();
  return isFree
    ? {
        status: "TRIALING",
        endsAt: new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000),
      }
    : {
        status: "ACTIVE",
        endsAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      };
}

/**
 * Parse the trial length in days. Defaults to 14 when TRIAL_DAYS is unset
 * or not a positive integer. Mirrors auth.service.parseTrialDays so trial
 * subscriptions created by the admin match onboarding trials.
 */
function parseTrialDays(): number {
  const raw = process.env.TRIAL_DAYS;
  if (!raw) return 14;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 14;
}

/**
 * Activate (or re-activate) a restaurant's subscription to a given plan.
 *
 * This is the super admin's "manual activation" primitive. It is used both
 * by the direct "assign plan" endpoint and by approving a pending
 * plan-change request. The subscription row is created when missing and
 * updated otherwise, with correct startsAt / endsAt dates.
 *
 * @throws AppError (404) if the restaurant does not exist.
 * @throws AppError (400) if the planKey is unknown.
 */
export async function assignRestaurantPlan(
  restaurantId: string,
  planKey: string,
  opts: { reviewedBy?: string | null; adminNote?: string | null } = {},
): Promise<{
  subscription: Subscription & { plan: Plan };
  request?: PlanChangeRequest & { plan: Plan; restaurant: Restaurant };
}> {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  // Validate the plan key against the catalog before touching Prisma: the
  // PlanKey column is a DB enum, so an unknown key would make Prisma throw
  // (500) instead of a clean client error. Reject unknown keys with 400.
  if (!VALID_PLAN_KEYS.includes(planKey)) {
    throw new AppError("Unknown plan", 400);
  }

  const plan = await prisma.plan.findUnique({
    where: { key: planKey as PlanKey },
  });
  if (!plan) {
    throw new AppError("Unknown plan", 400);
  }

  const { status, endsAt } = resolvePlanForActivation(planKey);
  const now = new Date();

  // Atomic upsert on the unique restaurantId: concurrent assignments
  // serialize in the database instead of racing read-then-create into a
  // unique-constraint violation (or a lost update).
  const subscription = await prisma.subscription.upsert({
    where: { restaurantId },
    create: {
      restaurantId,
      planId: plan.id,
      status,
      startsAt: now,
      endsAt,
    },
    update: {
      planId: plan.id,
      status,
      startsAt: now,
      endsAt,
    },
    include: { plan: true },
  });

  return { subscription };
}

/**
 * List every plan-change request, optionally filtered by status, newest
 * first. Used by the super admin's "Plan Change Requests" panel.
 */
export async function listPlanChangeRequests(filter?: {
  status?: PlanChangeRequestStatus;
}): Promise<
  Array<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }>
> {
  return restaurantRepository.listPlanChangeRequests(filter);
}

/**
 * Approve a pending plan-change request: activate the restaurant's
 * subscription to the requested plan, then mark the request APPROVED.
 *
 * Only the configured super admin may call this (enforced by
 * requireSuperAdmin on the route).
 *
 * @throws AppError (404) if the request does not exist.
 * @throws AppError (400) if the request is not in PENDING state.
 */
export async function approvePlanChangeRequest(
  requestId: string,
  opts: { reviewedBy: string; adminNote?: string | null },
): Promise<{
  request: PlanChangeRequest & { plan: Plan; restaurant: Restaurant };
  subscription: Subscription & { plan: Plan };
}> {
  // Single transaction with an atomic conditional claim: the request is
  // flipped PENDING → APPROVED with `updateMany({ status: "PENDING" })`
  // and the subscription upsert happens in the SAME transaction. Exactly
  // one concurrent caller can win the claim (count === 1); everyone else
  // observes count === 0 and gets the already-processed 400, and a
  // concurrent reject can never leave a REJECTED request whose
  // subscription was nevertheless activated (the old check-then-update-
  // then-assign sequence allowed exactly that split outcome).
  const outcome = await prisma.$transaction(async (tx) => {
    const request = await tx.planChangeRequest.findUnique({
      where: { id: requestId },
      include: { plan: true },
    });
    if (!request) return { kind: "not-found" as const };

    const claim = await tx.planChangeRequest.updateMany({
      where: { id: requestId, status: "PENDING" },
      data: {
        status: "APPROVED",
        reviewedBy: opts.reviewedBy,
        reviewedAt: new Date(),
        adminNote: opts.adminNote ?? null,
      },
    });
    if (claim.count !== 1) {
      const fresh = await tx.planChangeRequest.findUnique({
        where: { id: requestId },
        select: { status: true },
      });
      return {
        kind: "already-processed" as const,
        status: fresh?.status ?? request.status,
      };
    }

    const { status, endsAt } = resolvePlanForActivation(request.plan.key);
    const now = new Date();
    const subscription = await tx.subscription.upsert({
      where: { restaurantId: request.restaurantId },
      create: {
        restaurantId: request.restaurantId,
        planId: request.planId,
        status,
        startsAt: now,
        endsAt,
      },
      update: {
        planId: request.planId,
        status,
        startsAt: now,
        endsAt,
      },
      include: { plan: true },
    });

    const reviewedRequest = await tx.planChangeRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: { plan: true, restaurant: true },
    });
    return {
      kind: "ok" as const,
      request: reviewedRequest,
      subscription,
    };
  });

  if (outcome.kind === "not-found") {
    throw new AppError("Plan change request not found", 404);
  }
  if (outcome.kind === "already-processed") {
    throw new AppError(
      `Plan change request is already ${outcome.status.toLowerCase()}.`,
      400,
    );
  }
  return { request: outcome.request, subscription: outcome.subscription };
}

/**
 * Reject a pending plan-change request. The subscription is left untouched.
 *
 * @throws AppError (404) if the request does not exist.
 * @throws AppError (400) if the request is not in PENDING state or no note is given.
 */
export async function rejectPlanChangeRequest(
  requestId: string,
  opts: { reviewedBy: string; adminNote: string },
): Promise<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }> {
  // Atomic conditional claim (same pattern as approve): only the caller
  // whose PENDING → REJECTED updateMany actually flips the row wins;
  // concurrent approve/reject races resolve to exactly one terminal
  // state, decided inside the transaction. Error precedence is preserved
  // (404 → already-processed → missing note) by checking in that order.
  const outcome = await prisma.$transaction(async (tx) => {
    const request = await tx.planChangeRequest.findUnique({
      where: { id: requestId },
      select: { status: true },
    });
    if (!request) return { kind: "not-found" as const };
    if (request.status !== "PENDING") {
      return { kind: "already-processed" as const, status: request.status };
    }
    if (!opts.adminNote || opts.adminNote.trim() === "") {
      return { kind: "note-required" as const };
    }

    const claim = await tx.planChangeRequest.updateMany({
      where: { id: requestId, status: "PENDING" },
      data: {
        status: "REJECTED",
        reviewedBy: opts.reviewedBy,
        reviewedAt: new Date(),
        adminNote: opts.adminNote.trim(),
      },
    });
    if (claim.count !== 1) {
      const fresh = await tx.planChangeRequest.findUnique({
        where: { id: requestId },
        select: { status: true },
      });
      return {
        kind: "already-processed" as const,
        status: fresh?.status ?? request.status,
      };
    }

    const reviewedRequest = await tx.planChangeRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: { plan: true, restaurant: true },
    });
    return { kind: "ok" as const, request: reviewedRequest };
  });

  if (outcome.kind === "not-found") {
    throw new AppError("Plan change request not found", 404);
  }
  if (outcome.kind === "already-processed") {
    throw new AppError(
      `Plan change request is already ${outcome.status.toLowerCase()}.`,
      400,
    );
  }
  if (outcome.kind === "note-required") {
    throw new AppError("A rejection reason is required", 400);
  }
  return outcome.request;
}
