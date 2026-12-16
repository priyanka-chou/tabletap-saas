import type { NextFunction, Request, Response } from "express";

import {
  createCategory,
  deleteCategory,
  listCategories,
  reorderCategories,
  updateCategory,
} from "../services/menuCategories.service.js";
import {
  validateCreateMenuCategory,
  validateDeleteMenuCategory,
  validateReorderCategories,
  validateUpdateMenuCategory,
} from "../validations/menuCategories.validation.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";
import { resolveRestaurantId } from "../utils/requestPrincipal.js";

/**
 * Menu categories (Phase 19). Write operations are OWNER/MANAGER only
 * at the route level (`requireRole`); reads are open to every
 * authenticated principal of the restaurant.
 */

function extractCategoryId(raw: string | string[]): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError("Invalid category id", 400);
  }
  return raw;
}

// GET /api/menu/categories
export const listMenuCategoriesHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await resolveRestaurantId(req);
    const categories = await listCategories(restaurantId);
    successResponse(res, 200, "Menu categories fetched successfully", categories);
  },
);

// POST /api/menu/categories
export const createMenuCategoryHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await resolveRestaurantId(req);
    const data = validateCreateMenuCategory(req.body);
    const category = await createCategory(restaurantId, data);
    successResponse(res, 201, "Menu category created successfully", category);
  },
);

// PATCH /api/menu/categories/:id
export const updateMenuCategoryHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await resolveRestaurantId(req);
    const id = extractCategoryId(req.params.id);
    const data = validateUpdateMenuCategory(req.body);
    const category = await updateCategory(restaurantId, id, data);
    successResponse(res, 200, "Menu category updated successfully", category);
  },
);

// POST /api/menu/categories/reorder — registered before /:id routes so
// the literal segment wins over the param route.
export const reorderMenuCategoriesHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await resolveRestaurantId(req);
    const { order } = validateReorderCategories(req.body);
    const categories = await reorderCategories(restaurantId, order);
    successResponse(res, 200, "Menu categories reordered successfully", categories);
  },
);

// DELETE /api/menu/categories/:id
export const deleteMenuCategoryHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await resolveRestaurantId(req);
    const id = extractCategoryId(req.params.id);
    const { reassignToCategoryId } = validateDeleteMenuCategory(req.body);
    const result = await deleteCategory(restaurantId, id, reassignToCategoryId);
    successResponse(res, 200, "Menu category deleted successfully", result);
  },
);
