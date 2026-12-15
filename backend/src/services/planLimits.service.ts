import { prisma } from "../config/prisma.js";
import { AppError } from "../error/AppError.js";
import type { Prisma } from "../generated/prisma/client.js";

/**
 * Subscription plan-limit enforcement (Phase 15).
 *
 * Limits live on the Plan catalog row (`maxTables`, `maxMenuItems`);
 * `null` means unlimited. Enforcement happens inside the creation
 * transaction, under a per-restaurant advisory lock shared by the table
 * and menu-item creation paths:
 *
 *   SELECT pg_advisory_xact_lock(hashtext('plan-limit:' || restaurantId))
 *
 * (same established pattern as per-restaurant order numbering). The lock
 * key is deliberately identical for tables and menu items: both paths
 * serialize per restaurant, so simultaneous creates — even mixed
 * table+menu bursts — cannot jointly slip past a count check, while
 * different restaurants never block each other.
 *
 * Semantics (mirroring `authenticate`):
 *  - No subscription row (or a dangling plan) → unlimited. Authenticated
 *    creation for such a restaurant is already allowed by the expiry
 *    gate, which only blocks when a subscription exists and is expired.
 *  - Expired/cancelled/suspended are blocked earlier by `authenticate`
 *    (403) and never reach this check.
 *  - The configured super admin (`ADMIN_EMAIL` owner) is exempt, exactly
 *    as for the suspension/expiry gates.
 *  - Downgrades never delete existing records: creation is rejected
 *    while `count >= limit` and works again once deletions bring the
 *    count back below the limit.
 */

export type PlanLimitKind = "tables" | "menuItems";

/** Stable machine-readable code returned in the error envelope. */
export const PLAN_LIMIT_REACHED_CODE = "PLAN_LIMIT_REACHED";

/** A Prisma interactive-transaction client. */
export type PlanLimitTxClient = Prisma.TransactionClient;

/**
 * Run `fn` in a transaction holding the per-restaurant plan-limit lock.
 * Both creation paths (tables, menu items) go through this helper so the
 * lock key and transaction boundary stay consistent.
 */
export async function withPlanLimitLock<T>(
  restaurantId: string,
  fn: (tx: PlanLimitTxClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"plan-limit:" + restaurantId}))`;
    return fn(tx);
  });
}

/**
 * Throw 403 PLAN_LIMIT_REACHED when the restaurant is already at its
 * plan limit for `kind`. Must be called inside `withPlanLimitLock`'s
 * transaction (lock held) so the count and the subsequent insert are
 * atomic against concurrent creates.
 */
export async function assertWithinPlanLimit(
  tx: PlanLimitTxClient,
  restaurantId: string,
  kind: PlanLimitKind,
): Promise<void> {
  const restaurant = await tx.restaurant.findUnique({
    where: { id: restaurantId },
    select: { ownerId: true },
  });
  if (!restaurant) {
    // No such restaurant: let the caller's FK handling produce its
    // usual error; there is no plan to enforce against.
    return;
  }

  // Super-admin exemption (consistent with authenticate/socket gates).
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail) {
    const owner = await tx.user.findUnique({
      where: { id: restaurant.ownerId },
      select: { email: true },
    });
    if (owner?.email?.trim().toLowerCase() === adminEmail) {
      return;
    }
  }

  const subscription = await tx.subscription.findUnique({
    where: { restaurantId },
    include: { plan: true },
  });
  if (!subscription?.plan) {
    // No subscription row (or dangling plan): unlimited, mirroring the
    // expiry gate in `authenticate`.
    return;
  }

  const limit =
    kind === "tables"
      ? subscription.plan.maxTables
      : subscription.plan.maxMenuItems;
  if (limit === null) return; // unlimited

  const count =
    kind === "tables"
      ? await tx.table.count({ where: { restaurantId } })
      : await tx.menuItem.count({ where: { restaurantId } });

  if (count >= limit) {
    const label = kind === "tables" ? "tables" : "menu items";
    throw new AppError(
      `Your ${subscription.plan.name} plan allows up to ${limit} ${label}. Upgrade your plan to create more.`,
      403,
      PLAN_LIMIT_REACHED_CODE,
    );
  }
}
