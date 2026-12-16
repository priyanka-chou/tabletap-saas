import { prisma } from "../config/prisma.js";
import { AppError } from "../error/AppError.js";
import {
  menuCategoryRepository,
  type MenuCategoryWithCount,
} from "../repositories/menuCategories.repository.js";
import type {
  CreateMenuCategoryInput,
  UpdateMenuCategoryInput,
} from "../validations/menuCategories.validation.js";
import { MENU_CATEGORIES } from "../validations/menu.validation.js";
import type { MenuCategory, Prisma } from "../generated/prisma/client.js";

/**
 * Dynamic menu categories (Phase 19, Option A).
 *
 * Categories are restaurant-owned rows; menu items reference them by
 * `categoryId` (authoritative) while the legacy `category` name string
 * is kept in sync during the transition. Renames therefore never orphan
 * items — the FK is identity, the string is a shadow for old readers.
 */

export interface CategoryView {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  itemCount: number;
}

function toView(row: MenuCategoryWithCount | MenuCategory, itemCount?: number): CategoryView {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sortOrder,
    active: row.active,
    itemCount: itemCount ?? ("_count" in row ? row._count.items : 0),
  };
}

export async function listCategories(
  restaurantId: string,
): Promise<CategoryView[]> {
  const rows = await menuCategoryRepository.findManyByRestaurantId(restaurantId);
  return rows.map((r) => toView(r));
}

async function assertNameAvailable(
  restaurantId: string,
  name: string,
  excludeId?: string,
): Promise<void> {
  const dupe = await menuCategoryRepository.findByNameInsensitive(restaurantId, name);
  if (dupe && dupe.id !== excludeId) {
    throw new AppError(
      "A category with this name already exists for your restaurant",
      409,
    );
  }
}

export async function createCategory(
  restaurantId: string,
  data: CreateMenuCategoryInput,
): Promise<CategoryView> {
  const name = data.name.trim();
  await assertNameAvailable(restaurantId, name);
  const sortOrder =
    data.sortOrder ?? (await menuCategoryRepository.maxSortOrder(restaurantId)) + 1;
  const created = await menuCategoryRepository.create(restaurantId, {
    name,
    sortOrder,
  });
  return toView(created, 0);
}

export async function updateCategory(
  restaurantId: string,
  id: string,
  data: UpdateMenuCategoryInput,
): Promise<CategoryView> {
  const existing = await menuCategoryRepository.findById(restaurantId, id);
  if (!existing) {
    throw new AppError("Category not found", 404);
  }
  if (data.name !== undefined) {
    await assertNameAvailable(restaurantId, data.name.trim(), id);
  }

  const renamed =
    data.name !== undefined && data.name.trim() !== existing.name;
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.menuCategory.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
        ...(data.active !== undefined ? { active: data.active } : {}),
      },
    });
    if (renamed) {
      // Keep the legacy shadow string in sync for transition readers;
      // the FK relationship itself is untouched by a rename.
      await tx.menuItem.updateMany({
        where: { categoryId: id, restaurantId },
        data: { category: row.name },
      });
    }
    return row;
  });

  const itemCount = await menuCategoryRepository.countItems(id);
  return toView(updated, itemCount);
}

/**
 * Reorder: `order` must be exactly the restaurant's category id set
 * (duplicates already rejected by validation). All updates happen in
 * one transaction; any unknown id rejects the whole reorder with 400.
 */
export async function reorderCategories(
  restaurantId: string,
  order: string[],
): Promise<CategoryView[]> {
  const all = await menuCategoryRepository.findManyByRestaurantId(restaurantId);
  const ownedIds = new Set(all.map((c) => c.id));
  const isExactSet =
    order.length === ownedIds.size && order.every((id) => ownedIds.has(id));
  if (!isExactSet) {
    throw new AppError(
      "order must contain every category id of the restaurant exactly once",
      400,
    );
  }
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < order.length; i++) {
      await tx.menuCategory.update({
        where: { id: order[i] },
        data: { sortOrder: i },
      });
    }
  });
  return listCategories(restaurantId);
}

/**
 * Delete a category. Referenced items block deletion with
 * 409 CATEGORY_IN_USE unless a valid same-restaurant reassignment
 * target is supplied, in which case items move first (legacy string
 * synced to the target name) inside the same transaction.
 */
export async function deleteCategory(
  restaurantId: string,
  id: string,
  reassignToCategoryId?: string,
): Promise<{ id: string; deleted: boolean }> {
  const existing = await menuCategoryRepository.findById(restaurantId, id);
  if (!existing) {
    throw new AppError("Category not found", 404);
  }

  let target: MenuCategory | null = null;
  if (reassignToCategoryId !== undefined) {
    if (reassignToCategoryId === id) {
      throw new AppError("Cannot reassign items to the category being deleted", 400);
    }
    target = await menuCategoryRepository.findById(restaurantId, reassignToCategoryId);
    if (!target) {
      throw new AppError("Reassignment category not found", 404);
    }
  }

  await prisma.$transaction(async (tx) => {
    const count = await tx.menuItem.count({ where: { categoryId: id } });
    if (count > 0 && !target) {
      // Thrown inside the tx → rollback (nothing was written yet).
      throw new AppError(
        "This category still has menu items. Reassign them to another category or delete the items first.",
        409,
        "CATEGORY_IN_USE",
      );
    }
    if (count > 0 && target) {
      await tx.menuItem.updateMany({
        where: { categoryId: id, restaurantId },
        data: { categoryId: target.id, category: target.name },
      });
    }
    await tx.menuCategory.delete({ where: { id } });
  });

  return { id, deleted: true };
}

type CategoryReader = Pick<Prisma.TransactionClient, "menuCategory">;

/**
 * Resolve a menu item's category from either a canonical categoryId or
 * a legacy category NAME (transition compatibility). Scoped strictly to
 * the restaurant; inactive categories reject new assignments.
 * Returns the authoritative {id, name} to persist (legacy string sync).
 *
 * @throws AppError (404) categoryId given but not found in this restaurant
 * @throws AppError (400) inactive category, unknown legacy name, or neither given
 */
export async function resolveCategoryForItem(
  restaurantId: string,
  input: { categoryId?: string | null; categoryName?: string | null },
  tx?: Prisma.TransactionClient,
): Promise<{ id: string; name: string }> {
  const reader: CategoryReader = tx ?? prisma;
  if (input.categoryId) {
    const found = await reader.menuCategory.findFirst({
      where: { id: input.categoryId, restaurantId },
    });
    if (!found) throw new AppError("Category not found", 404);
    if (!found.active) throw new AppError("Category is inactive", 400);
    return { id: found.id, name: found.name };
  }
  if (input.categoryName && input.categoryName.trim() !== "") {
    const name = input.categoryName.trim();
    const findByName = () =>
      reader.menuCategory.findFirst({
        where: {
          restaurantId,
          name: { equals: name, mode: "insensitive" },
        },
      });
    let found = await findByName();
    if (!found) {
      // Transition compatibility (Phase 19): a restaurant with NO
      // categories yet (pre-dating dynamic categories, or seeded
      // directly in tests) gets the four legacy defaults seeded on
      // first use, then resolution retries. Restaurants that already
      // have categories reject unknown names strictly (400) — a typo
      // must never silently invent a category.
      const count = await reader.menuCategory.count({ where: { restaurantId } });
      if (count === 0) {
        await reader.menuCategory.createMany({
          data: MENU_CATEGORIES.map((defaultName, i) => ({
            restaurantId,
            name: defaultName,
            sortOrder: i,
            active: true,
          })),
        });
        found = await findByName();
      }
    }
    if (!found) {
      throw new AppError(
        "category must be one of the restaurant's categories",
        400,
      );
    }
    if (!found.active) throw new AppError("Category is inactive", 400);
    return { id: found.id, name: found.name };
  }
  throw new AppError("categoryId is required", 400);
}
