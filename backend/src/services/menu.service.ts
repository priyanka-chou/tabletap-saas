import { unlinkSync } from "fs";
import path from "path";
import type { MenuItem } from "../generated/prisma/client.js";

/**
 * Best-effort removal of a locally uploaded menu image (`/uploads/<file>`).
 * External URLs and anything else are ignored; the basename is taken so a
 * stored value can never traverse outside the uploads directory.
 */
function unlinkMenuImage(imageUrl: string | null | undefined): void {
  if (!imageUrl || !imageUrl.startsWith("/uploads/")) return;
  try {
    unlinkSync(path.join(process.cwd(), "uploads", path.basename(imageUrl)));
  } catch {
    // Already gone or not removable — cleanup must never fail the request.
  }
}
import {
  menuRepository,
  type CreateMenuItemData,
  type UpdateMenuItemData,
} from "../repositories/menu.repository.js";
import { AppError } from "../error/AppError.js";
import { resolveCategoryForItem } from "./menuCategories.service.js";
import {
  assertWithinPlanLimit,
  withPlanLimitLock,
} from "./planLimits.service.js";

/**
 * Menu item service — business rules for CRUD on menu items.
 *
 * This module sits between the controller and the repository:
 *
 * - The controller hands it already-validated payloads (from
 *   `menu.validation.ts`) and an authenticated `restaurantId`.
 * - It performs ownership checks against the repository and throws
 *   `AppError` on any missing / foreign-restaurant resource.
 * - It does not touch Prisma directly, does not read `req`/`res`, and
 *   does not re-validate input.
 */

// ─── Public types ──────────────────────────────────────────────────────────

/** Result returned by `deleteMenuItem`. */
export interface DeleteMenuItemResult {
  id: string;
  deleted: boolean;
}

// ─── Read ─────────────────────────────────────────────────────────────────

/**
 * List every menu item that belongs to the given restaurant.
 *
 * The repository scopes the query by `restaurantId`, so a caller can never
 * see another restaurant's items.
 *
 * @param restaurantId the owner's restaurant id (from the authenticated
 *   user's JWT, resolved by the controller).
 * @returns every MenuItem row for that restaurant, newest first.
 */
export async function getMenuItems(restaurantId: string): Promise<MenuItem[]> {
  return menuRepository.findManyByRestaurantId(restaurantId);
}

// ─── Create ────────────────────────────────────────────────────────────────

/**
 * Create a new menu item for the given restaurant.
 *
 * `data` is the fully-validated create payload from
 * `validateCreateMenuItem` — every field is concrete (no undefineds), so
 * the service passes it through to the repository without defaulting.
 *
 * @param restaurantId the owner's restaurant id.
 * @param data         validated create payload.
 * @returns the newly created MenuItem row.
 *
 * @throws AppError (404) when the restaurant does not exist (the FK will
 *   refuse the insert; Prisma surfaces this as P2003 which the global
 *   error middleware maps to a 404-equivalent).
 */
export async function createMenuItem(
  restaurantId: string,
  data: CreateMenuItemData,
): Promise<MenuItem> {
  // Plan-limit gate (Phase 15): count-check + insert inside the shared
  // per-restaurant advisory-lock transaction (same lock key as table
  // creation), so concurrent creates cannot jointly exceed the plan's
  // maxMenuItems. At-limit throws 403 PLAN_LIMIT_REACHED; null limits
  // are unlimited. On rejection the controller unlinks any uploaded
  // image, so no orphan file remains.
  return withPlanLimitLock(restaurantId, async (tx) => {
    await assertWithinPlanLimit(tx, restaurantId, "menuItems");
    // Phase 19: resolve the category authoritatively (id preferred,
    // legacy name fallback), scoped to this restaurant, inside the same
    // transaction as the limit check + insert.
    const category = await resolveCategoryForItem(
      restaurantId,
      { categoryId: data.categoryId, categoryName: data.category },
      tx,
    );
    return menuRepository.create(
      restaurantId,
      { ...data, categoryId: category.id, category: category.name },
      tx,
    );
  });
}

// ─── Update ────────────────────────────────────────────────────────────────

/**
 * Update an existing menu item, only when it belongs to the given
 * restaurant.
 *
 * Steps:
 * 1. Look the item up with `findMenuItemByRestaurantAndId` — a scoped
 *    query that returns `null` for both "does not exist" and "belongs to
 *    another restaurant". The caller cannot tell the two cases apart,
 *    which is intentional (prevents item enumeration across accounts).
 * 2. If not found → 404.
 * 3. Delegate the write to the repository.
 *
 * `data` is the partially-populated update payload from
 * `validateUpdateMenuItem`; only the fields the caller provided are
 * written, all others keep their existing DB values.
 *
 * @param restaurantId the owner's restaurant id.
 * @param id           the menu item id from the URL.
 * @param data         validated update payload (may be empty).
 * @returns the updated MenuItem row.
 *
 * @throws AppError (404) when the item is not found or belongs to a
 *   different restaurant.
 */
export async function updateMenuItem(
  restaurantId: string,
  id: string,
  data: UpdateMenuItemData,
): Promise<MenuItem> {
  const item = await menuRepository.findMenuItemByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!item) {
    throw new AppError("Menu item not found", 404);
  }

  // Phase 19: when the category is being changed (by id or legacy name),
  // resolve it authoritatively and sync the legacy name string. The
  // update-many input takes the relation connect form, not the raw FK.
  const updateData: UpdateMenuItemData = { ...data };
  const requestedCategoryId = (
    data as { categoryId?: unknown }
  ).categoryId;
  if (requestedCategoryId !== undefined || data.category !== undefined) {
    const category = await resolveCategoryForItem(restaurantId, {
      categoryId:
        typeof requestedCategoryId === "string"
          ? requestedCategoryId
          : undefined,
      categoryName:
        typeof data.category === "string" ? data.category : undefined,
    });
    delete (updateData as { categoryId?: unknown }).categoryId;
    updateData.categoryRef = { connect: { id: category.id } };
    updateData.category = category.name;
  }

  const updated = await menuRepository.update(restaurantId, id, updateData);

  // A replaced image leaves the previous upload orphaned — remove it.
  if (data.imageUrl && data.imageUrl !== item.imageUrl) {
    unlinkMenuImage(item.imageUrl);
  }

  return updated;
}

// ─── Delete ────────────────────────────────────────────────────────────────

/**
 * Delete a menu item, only when it belongs to the given restaurant.
 *
 * Mirrors `updateMenuItem`'s ownership check (scoped lookup → 404 on
 * miss), then delegates the write to the repository.
 *
 * @param restaurantId the owner's restaurant id.
 * @param id           the menu item id from the URL.
 * @returns a small confirmation payload suitable for the controller's
 *   `successResponse` data slot.
 *
 * @throws AppError (404) when the item is not found or belongs to a
 *   different restaurant.
 */
export async function deleteMenuItem(
  restaurantId: string,
  id: string,
): Promise<DeleteMenuItemResult> {
  const item = await menuRepository.findMenuItemByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!item) {
    throw new AppError("Menu item not found", 404);
  }

  await menuRepository.delete(restaurantId, id);

  // Remove the uploaded image too, so deletes don't leak files on disk.
  unlinkMenuImage(item.imageUrl);

  return { id, deleted: true };
}

// ─── Availability toggle ──────────────────────────────────────────────────

/**
 * Toggle a menu item's `available` flag, only when it belongs to the
 * given restaurant.
 *
 * This is a fast-path wrapper around `updateMenuItem` that writes exactly
 * one field — useful for the UI's inline "Available" switch without
 * touching the rest of the item.
 *
 * Steps:
 * 1. Scoped lookup (returns `null` for missing or foreign-restaurant
 *    items) → 404 on miss.
 * 2. Delegate to the repository with a `{ available }`-only payload.
 *
 * @param restaurantId the owner's restaurant id.
 * @param id           the menu item id from the URL.
 * @param available    the new availability state.
 * @returns the updated MenuItem row (the caller can read `available`
 *   back from it to optimistically revert on UI failure).
 *
 * @throws AppError (404) when the item is not found or belongs to a
 *   different restaurant.
 */
export async function updateMenuItemAvailability(
  restaurantId: string,
  id: string,
  available: boolean,
): Promise<MenuItem> {
  const item = await menuRepository.findMenuItemByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!item) {
    throw new AppError("Menu item not found", 404);
  }

  return menuRepository.update(restaurantId, id, { available });
}
