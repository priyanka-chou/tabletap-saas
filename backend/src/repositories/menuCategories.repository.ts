import { prisma } from "../config/prisma.js";
import type {
  MenuCategory,
  Prisma,
} from "../generated/prisma/client.js";

/**
 * MenuCategory repository — database operations only (Phase 19).
 * Every query is scoped by restaurantId. Categories are referenced by
 * menu items via `categoryId` (ON DELETE RESTRICT), so a category in
 * use can never vanish under its items.
 */

export interface CreateMenuCategoryData {
  name: string;
  sortOrder?: number;
  active?: boolean;
}

export type MenuCategoryWithCount = MenuCategory & {
  _count: { items: number };
};

export interface MenuCategoryRepository {
  findManyByRestaurantId(
    restaurantId: string,
  ): Promise<MenuCategoryWithCount[]>;
  findById(restaurantId: string, id: string): Promise<MenuCategory | null>;
  findByNameInsensitive(
    restaurantId: string,
    name: string,
  ): Promise<MenuCategory | null>;
  create(
    restaurantId: string,
    data: CreateMenuCategoryData,
  ): Promise<MenuCategory>;
  update(
    restaurantId: string,
    id: string,
    data: Prisma.MenuCategoryUpdateManyMutationInput,
  ): Promise<MenuCategory>;
  delete(restaurantId: string, id: string): Promise<void>;
  countItems(categoryId: string): Promise<number>;
  maxSortOrder(restaurantId: string): Promise<number>;
}

export class MenuCategoryRepositoryImpl implements MenuCategoryRepository {
  async findManyByRestaurantId(
    restaurantId: string,
  ): Promise<MenuCategoryWithCount[]> {
    return prisma.menuCategory.findMany({
      where: { restaurantId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { items: true } } },
    });
  }

  async findById(
    restaurantId: string,
    id: string,
  ): Promise<MenuCategory | null> {
    return prisma.menuCategory.findFirst({ where: { id, restaurantId } });
  }

  async findByNameInsensitive(
    restaurantId: string,
    name: string,
  ): Promise<MenuCategory | null> {
    return prisma.menuCategory.findFirst({
      where: {
        restaurantId,
        name: { equals: name, mode: "insensitive" },
      },
    });
  }

  async create(
    restaurantId: string,
    data: CreateMenuCategoryData,
  ): Promise<MenuCategory> {
    return prisma.menuCategory.create({
      data: { ...data, restaurantId },
    });
  }

  async update(
    restaurantId: string,
    id: string,
    data: Prisma.MenuCategoryUpdateManyMutationInput,
  ): Promise<MenuCategory> {
    const existing = await this.findById(restaurantId, id);
    if (!existing) {
      const error = new Error("Record to update does not exist.");
      (error as { code?: string }).code = "P2025";
      throw error;
    }
    return prisma.menuCategory.update({ where: { id }, data });
  }

  async delete(restaurantId: string, id: string): Promise<void> {
    const existing = await this.findById(restaurantId, id);
    if (!existing) {
      const error = new Error("Record to delete does not exist.");
      (error as { code?: string }).code = "P2025";
      throw error;
    }
    await prisma.menuCategory.delete({ where: { id } });
  }

  async countItems(categoryId: string): Promise<number> {
    return prisma.menuItem.count({ where: { categoryId } });
  }

  async maxSortOrder(restaurantId: string): Promise<number> {
    const agg = await prisma.menuCategory.aggregate({
      where: { restaurantId },
      _max: { sortOrder: true },
    });
    return agg._max.sortOrder ?? -1;
  }
}

export const menuCategoryRepository: MenuCategoryRepository =
  new MenuCategoryRepositoryImpl();
