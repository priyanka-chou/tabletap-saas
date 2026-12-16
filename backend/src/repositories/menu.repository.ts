import { prisma } from "../config/prisma.js";
import type {
  MenuItem,
  Prisma,
} from "../generated/prisma/client.js";

/**
 * Menu item repository — database operations only.
 *
 * This module is the single place that reads and writes MenuItem rows.
 * Every query is scoped by restaurantId so a restaurant can never access,
 * update, or delete another restaurant's menu items.
 *
 * No validation, HTTP handling, authentication logic, or business rules
 * belong here; those concerns live in the service layer above.
 */

export interface CreateMenuItemData {
  name: string;
  description?: string;
  category: string;
  /** Authoritative category link (Phase 19); `category` is its synced name. */
  categoryId?: string | null;
  price: number;
  imageUrl?: string;
  available?: boolean;
}

export type UpdateMenuItemData = Prisma.MenuItemUpdateInput;

export interface MenuItemRepository {
  findManyByRestaurantId(restaurantId: string): Promise<MenuItem[]>;
  findMenuItemByRestaurantAndId(
    restaurantId: string,
    id: string,
  ): Promise<MenuItem | null>;
  create(
    restaurantId: string,
    data: CreateMenuItemData,
    tx?: Prisma.TransactionClient,
  ): Promise<MenuItem>;
  update(
    restaurantId: string,
    id: string,
    data: UpdateMenuItemData,
  ): Promise<MenuItem>;
  delete(restaurantId: string, id: string): Promise<void>;
}

export class MenuItemRepositoryImpl implements MenuItemRepository {
  /** List all menu items for a restaurant, newest first. */
  async findManyByRestaurantId(restaurantId: string): Promise<MenuItem[]> {
    return prisma.menuItem.findMany({
      where: { restaurantId },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Look up a single menu item by id, but only if it belongs to the given
   * restaurant. Returns null when the item does not exist or belongs to
   * a different restaurant — callers cannot distinguish the two cases,
   * which is intentional (prevents item enumeration across accounts).
   */
  async findMenuItemByRestaurantAndId(
    restaurantId: string,
    id: string,
  ): Promise<MenuItem | null> {
    return prisma.menuItem.findFirst({
      where: { id, restaurantId },
    });
  }

  /** Persist a new menu item for a restaurant. Returns the created record. */
  async create(
    restaurantId: string,
    data: CreateMenuItemData,
    tx?: Prisma.TransactionClient,
  ): Promise<MenuItem> {
    return (tx ?? prisma).menuItem.create({
      data: {
        ...data,
        restaurantId,
      },
    });
  }

  /**
   * Update a menu item only if it belongs to the given restaurant.
   *
   * Mirrors the same composite where-clause approach as `delete`.
   * Throws Prisma's P2025 (record not found) when no matching row exists;
   * the service layer above maps that to a 404.
   */
  async update(
    restaurantId: string,
    id: string,
    data: UpdateMenuItemData,
  ): Promise<MenuItem> {
    await this.assertMenuItemBelongsToRestaurant(restaurantId, id);
    return prisma.menuItem.update({
      where: { id },
      data,
    });
  }

  /**
   * Delete a menu item only if it belongs to the given restaurant.
   *
   * Mirrors the same composite where-clause approach as `update`.
   * Throws Prisma's P2025 (record not found) when no matching row exists.
   */
  async delete(restaurantId: string, id: string): Promise<void> {
    await this.assertMenuItemBelongsToRestaurant(restaurantId, id);
    await prisma.menuItem.delete({
      where: { id },
    });
  }

  /**
   * Private helper that throws when a menu item is not found or does not
   * belong to the given restaurant.
   *
   * Using `findFirst` here (instead of `findUnique` on `id` alone) ensures
   * that a lookup by foreign `id` never leaks cross-tenant data: the query
   * is always filtered by both `id` and `restaurantId`, so an item that
   * belongs to another restaurant simply does not exist from this
   * restaurant's perspective.
   */
  private async assertMenuItemBelongsToRestaurant(
    restaurantId: string,
    id: string,
  ): Promise<void> {
    const item = await prisma.menuItem.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!item) {
      // Prisma convention: throw P2025-equivalent so the service layer can
      // map it to a 404 "Menu item not found" response.
      const error = new Error(
        `Record to update or delete does not exist.`,
      );
      (error as { code?: string }).code = "P2025";
      throw error;
    }
  }
}

export const menuRepository: MenuItemRepository = new MenuItemRepositoryImpl();
