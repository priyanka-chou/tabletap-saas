import { prisma } from "../config/prisma.js";
import type {
  Plan,
  PlanChangeRequest,
  PlanKey,
  Restaurant,
  Subscription,
} from "../generated/prisma/client.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import fs from "node:fs";
import path from "node:path";
import { unlinkOwnedUpload } from "../utils/logoUrl.js";
// ─── Public types ──────────────────────────────────────────────────────────

export interface UpdateRestaurantInput {
  name?: string;
  phone?: string | null;
  address?: string | null;
  description?: string | null;
  logoUrl?: string | null;
}

export interface MeResult {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    restaurantName?: string;
    createdAt: string;
  };
  restaurant: Restaurant | null;
  subscription: (Subscription & { plan: Plan }) | null;
}

// ─── Restaurant ───────────────────────────────────────────────────────────

/**
 * Fetch the authenticated owner's restaurant by user id.
 *
 * @throws AppError (404) if the owner has no restaurant yet.
 */
export async function getMyRestaurant(userId: string): Promise<Restaurant> {
  const restaurant = await restaurantRepository.findRestaurantByOwnerId(userId);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }
  return restaurant;
}

/**
 * Update the authenticated owner's restaurant.
 *
 * - Validates + trims the incoming fields.
 * - Regenerates the slug (with a uniqueness suffix) only when the name
 *   changes, so an unchanged name keeps its existing slug.
 *
 * @throws AppError (404) if the owner has no restaurant.
 */
export async function updateMyRestaurant(
  userId: string,
  input: UpdateRestaurantInput,
): Promise<Restaurant> {
  const restaurant = await restaurantRepository.findRestaurantByOwnerId(userId);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  const data: {
    name?: string;
    phone?: string | null;
    address?: string | null;
    description?: string | null;
    logoUrl?: string | null;
    slug?: string;
  } = {};

  // Contact / branding fields — only set when the caller actually passed
  // a value (an explicit null means "clear this field").
  if (input.phone !== undefined) data.phone = input.phone;
  if (input.address !== undefined) data.address = input.address;
  if (input.description !== undefined) data.description = input.description;
  if (input.logoUrl !== undefined) data.logoUrl = input.logoUrl;

  // Name change → re-slug so the slug stays consistent with the new name.
  if (
    input.name !== undefined &&
    input.name.trim() !== "" &&
    input.name !== restaurant.name
  ) {
    data.name = input.name.trim();
    data.slug = await buildUniqueSlug(input.name, restaurant.id);
  }

  return restaurantRepository.updateRestaurant(restaurant.id, data);
}

/**
 * Build a unique slug from a restaurant name, skipping the caller's own
 * row so a rename to the same name does not collide with itself.
 */
async function buildUniqueSlug(name: string, restaurantId: string): Promise<string> {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const slug = base || "restaurant";

  const clash = await restaurantRepository.findRestaurantBySlug(slug);
  if (!clash || clash.id === restaurantId) return slug;

  let i = 2;
  for (;;) {
    const candidate = `${slug}-${i}`;
    const stillTaken = await restaurantRepository.findRestaurantBySlug(candidate);
    if (!stillTaken || stillTaken.id === restaurantId) return candidate;
    i += 1;
  }
}

// ─── Restaurant logo (Phase 20) ──────────────────────────────────────────

/**
 * Upload a restaurant logo for the restaurant identified by
 * `restaurantId` (the caller has already been authorized OWNER-only).
 *
 * The uploaded file is expected to already be stored in the uploads
 * directory (multer + magic-byte verification ran in middleware) and to
 * have been signature-verified. Its URL is recorded as an
 * application-owned "/uploads/<file>" path.
 *
 * Cleanup rules (Phase 20):
 *  - The database update happens FIRST. Only if it succeeds is the
 *    previous logo file unlinked (and only if it was an
 *    application-owned "/uploads/" path).
 *  - If the database update fails, the newly uploaded file is removed
 *    and the previous logo (database untouched) stays intact.
 *
 * @throws AppError (404) if the restaurant does not exist.
 */
export async function uploadRestaurantLogo(
  restaurantId: string,
  filePath: string,
): Promise<Restaurant> {
  const restaurant = await getRestaurantById(restaurantId);
  const fileUrl = `/uploads/${path.basename(filePath)}`;
  const previousLogo = restaurant.logoUrl;

  try {
    const updated = await restaurantRepository.updateRestaurant(restaurant.id, {
      logoUrl: fileUrl,
    });
    // Database update succeeded: the previous owned file may now go.
    unlinkOwnedUpload(previousLogo);
    return updated;
  } catch (error) {
    // Database update failed: remove the newly uploaded file and keep
    // the previous logo intact.
    try {
      fs.unlinkSync(filePath);
    } catch {
      /* best effort */
    }
    throw error;
  }
}

/**
 * Remove the restaurant's logo: the DB field is cleared to null and the
 * backing file is unlinked, but only if it was an application-owned
 * "/uploads/" path (external URLs are never touched).
 *
 * @throws AppError (404) if the restaurant does not exist.
 */
export async function removeRestaurantLogo(
  restaurantId: string,
): Promise<Restaurant> {
  const restaurant = await getRestaurantById(restaurantId);
  const previousLogo = restaurant.logoUrl;

  const updated = await restaurantRepository.updateRestaurant(restaurant.id, {
    logoUrl: null,
  });
  unlinkOwnedUpload(previousLogo);
  return updated;
}

// ─── Plans ────────────────────────────────────────────────────────────────

/**
 * Return every plan in the catalog, ordered by price.
 */
export async function listPlans(): Promise<Plan[]> {
  return restaurantRepository.findPlans();
}

// ─── Subscription ─────────────────────────────────────────────────────────

export interface SubscriptionView {
  status: "TRIALING" | "ACTIVE" | "EXPIRED" | "CANCELLED";
  planKey: PlanKey;
  planName: string;
  priceInr: number;
  startsAt: string;
  endsAt: string | null;
  /** Whole days of trial/subscription remaining (0 if expired or paid). */
  trialDaysRemaining: number;
}

/**
 * Compute the current subscription view for the owner's restaurant.
 *
 * If the stored subscription has an `endsAt` in the past (or is in the
 * EXPIRED / CANCELLED state), the status is reported as EXPIRED so the
 * UI can prompt for an upgrade. Paid (ACTIVE) plans have no trial
 * countdown, so trialDaysRemaining is 0.
 *
 * Returns `null` when the restaurant exists but has no subscription, so
 * callers can respond with HTTP 200 and `data: null` instead of a 404
 * (which browsers surface as a failed request). This is only the
 * "no subscription row" case — genuine errors still throw.
 *
 * @throws AppError (404) if the owner has no restaurant, or if the
 * subscription's plan no longer exists.
 */
export async function getMySubscription(
  userId: string,
): Promise<SubscriptionView | null> {
  const restaurant = await restaurantRepository.findRestaurantByOwnerId(userId);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }
  return getSubscriptionByRestaurantId(restaurant.id);
}

/**
 * Subscription view by restaurant id (Phase 17): the principal-scoped
 * core behind `getMySubscription`, used for staff principals (e.g. a
 * MANAGER viewing billing) whose identity is not the owner User.
 */
export async function getSubscriptionByRestaurantId(
  restaurantId: string,
): Promise<SubscriptionView | null> {
  const sub =
    await restaurantRepository.findSubscriptionByRestaurantId(restaurantId);
  if (!sub) {
    return null;
  }

  const plan = await restaurantRepository.findPlanById(sub.planId);
  if (!plan) {
    throw new AppError("Plan not found", 404);
  }

  const now = Date.now();
  const isExpired =
    sub.status === "EXPIRED" ||
    sub.status === "CANCELLED" ||
    (sub.endsAt !== null && sub.endsAt.getTime() < now);

  const status = isExpired ? "EXPIRED" : sub.status;

  // Trial days remaining: only meaningful while still in TRIALING with an
  // endsAt in the future. Paid plans always report 0.
  let trialDaysRemaining = 0;
  if (status === "TRIALING" && sub.endsAt !== null) {
    trialDaysRemaining = Math.max(
      0,
      Math.ceil((sub.endsAt.getTime() - now) / (24 * 60 * 60 * 1000)),
    );
  }

  return {
    status,
    planKey: plan.key,
    planName: plan.name,
    priceInr: plan.priceInr,
    startsAt: sub.startsAt.toISOString(),
    endsAt: sub.endsAt ? sub.endsAt.toISOString() : null,
    trialDaysRemaining,
  };
}

/**
 * Switch the owner's subscription to a different plan.
 *
 * Payment is not wired up yet, so:
 * - In production (NODE_ENV=production) this returns 501 with a clear
 *   message — the billing flow must go through a real gateway.
 * - In development the plan is switched directly (the subscription row is
 *   updated to the new plan with an ACTIVE status and a 30-day window).
 *
 * A restaurant whose stored status is EXPIRED or CANCELLED may still be
 * "switched" to a new plan: the status is reset to ACTIVE (or TRIALING
 * for FREE_TRIAL) and the start/end dates are refreshed. This is the MVP
 * path for "an owner who let the trial lapse and now wants to upgrade".
 *
 * @throws AppError (501) in production.
 * @throws AppError (404) if the owner has no restaurant/subscription.
 * @throws AppError (400) if the requested planKey is not a valid plan.
 */
export async function changeSubscription(
  userId: string,
  planKey: string,
): Promise<SubscriptionView> {
  // TODO: integrate a real payment gateway before enabling this in production.
  if (process.env.NODE_ENV === "production") {
    throw new AppError("Payments not enabled yet", 501);
  }

  const restaurant = await restaurantRepository.findRestaurantByOwnerId(userId);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  const plan = await restaurantRepository.findPlanByKey(planKey as PlanKey);
  if (!plan) {
    throw new AppError("Unknown plan", 400);
  }

  const sub = await restaurantRepository.findSubscriptionByRestaurantId(restaurant.id);
  if (!sub) {
    throw new AppError("No subscription found", 404);
  }

  const now = new Date();
  const isFree = plan.key === "FREE_TRIAL";
  const status = isFree ? "TRIALING" : "ACTIVE";
  const endsAt = isFree
    ? new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000)
    : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  await restaurantRepository.updateSubscription(sub.id, {
    planId: plan.id,
    status,
    startsAt: now,
    endsAt,
  });

  const view = await getMySubscription(userId);
  if (!view) {
    // Unreachable in normal flow — the subscription row existed above and
    // was just updated. Guarded so this function's non-null return type
    // stays honest if the row were deleted concurrently.
    throw new AppError("No subscription found", 404);
  }
  return view;
}

// Catalog keys accepted for plan activation/requests. Validated before any
// Prisma enum lookup so unknown keys surface as 400, not 500.
const VALID_PLAN_KEYS = ["FREE_TRIAL", "BASIC", "PRO"];

/**
 * Record a plan-change request for the authenticated owner's restaurant.
 *
 * The request is stored in PENDING state — the subscription is NOT touched.
 * Only the platform operator (super admin) can approve it, after manually
 * verifying the payment (received externally, e.g. cash or bank transfer).
 *
 * A restaurant may have at most one PENDING request at a time.
 *
 * @throws AppError (404) if the owner has no restaurant.
 * @throws AppError (400) if the planKey is not in the catalog.
 * @throws AppError (409) if a PENDING request already exists for this restaurant.
 */

export async function requestPlanChange(
  userId: string,
  input: { planKey: string; paymentReference?: string | null },
): Promise<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }> {
  const restaurant = await restaurantRepository.findRestaurantByOwnerId(userId);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  // Validate against the catalog before Prisma sees the value: PlanKey is a
  // DB enum, so an unknown key (e.g. "GOLD") makes Prisma throw a
  // PrismaClientValidationError (500) instead of a clean client error.
  // Mirrors admin.service.assignRestaurantPlan.
  if (!VALID_PLAN_KEYS.includes(input.planKey)) {
    throw new AppError("Unknown plan", 400);
  }

  // Serialize the pending-check + create on the restaurant row: two
  // concurrent requests must not both pass the check and create duplicate
  // PENDING rows (the one-PENDING-per-restaurant invariant).
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${restaurant.id} FOR UPDATE`;

    const existing = await tx.planChangeRequest.findFirst({
      where: { restaurantId: restaurant.id, status: "PENDING" },
    });
    if (existing) {
      throw new AppError(
        "A plan change request is already pending for your restaurant. Wait for the operator to review it.",
        409,
      );
    }

    const plan = await tx.plan.findUnique({
      where: { key: input.planKey as PlanKey },
    });
    if (!plan) {
      throw new AppError("Unknown plan", 400);
    }

    return tx.planChangeRequest.create({
      data: {
        restaurantId: restaurant.id,
        planId: plan.id,
        paymentReference: input.paymentReference ?? null,
        status: "PENDING",
      },
      include: { plan: true, restaurant: true },
    });
  });
}

/**
 * List the authenticated owner's plan-change requests for their restaurant,
 * newest first. Used to show the owner the status of a submitted request.
 */
export async function getMyPlanChangeRequests(
  userId: string,
): Promise<Array<PlanChangeRequest & { plan: Plan }>> {
  const restaurant = await restaurantRepository.findRestaurantByOwnerId(userId);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  return getPlanChangeRequestsByRestaurantId(restaurant.id);
}

/** Requests by restaurant id (Phase 17 principal-scoped core). */
export async function getPlanChangeRequestsByRestaurantId(
  restaurantId: string,
): Promise<Array<PlanChangeRequest & { plan: Plan }>> {
  return restaurantRepository.listPlanChangeRequests({ restaurantId });
}

/**
 * Restaurant row by id for principal-scoped reads (Phase 17).
 * @throws AppError (404) if no such restaurant exists.
 */
export async function getRestaurantById(restaurantId: string) {
  const restaurant = await restaurantRepository.findRestaurantById(restaurantId);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }
  return restaurant;
}

// ─── /auth/me (user + restaurant + subscription) ─────────────────────────

/**
 * Assemble the GET /auth/me payload: the safe user record, their
 * restaurant, and their current subscription (with plan).
 *
 * The user is always present (it came from the verified JWT); the
 * restaurant + subscription are optional so the endpoint degrades
 * gracefully if the data was removed.
 */
export async function getCurrentUserFull(
  userId: string,
): Promise<MeResult> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const restaurant = await restaurantRepository.findRestaurantByOwnerId(userId);
  const sub = restaurant
    ? await restaurantRepository.findSubscriptionByRestaurantId(restaurant.id)
    : null;
  const subWithPlan = sub
    ? await prisma.subscription.findUniqueOrThrow({
        where: { id: sub.id },
        include: { plan: true },
      })
    : null;

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      restaurantName: restaurant?.name,
      createdAt: user.createdAt.toISOString(),
    },
    restaurant: restaurant ?? null,
    subscription: subWithPlan ?? null,
  };
}
