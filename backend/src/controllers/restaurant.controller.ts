import type { NextFunction, Request, Response } from "express";
import {
  getMyRestaurant,
  getRestaurantById,
  updateMyRestaurant,
  uploadRestaurantLogo,
  removeRestaurantLogo,
} from "../services/restaurant.service.js";
import { resolveRestaurantId } from "../utils/requestPrincipal.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";
import { AppError } from "../error/AppError.js";

/**
 * GET /api/restaurants/me (authenticate)
 *
 * Returns the authenticated owner's restaurant.
 */
export const getMyRestaurantHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    // Phase 17: principal-scoped (owners and staff read their restaurant).
    const restaurantId = await resolveRestaurantId(req);
    const restaurant = await getRestaurantById(restaurantId);

    successResponse(res, 200, "Restaurant fetched successfully", restaurant);
  },
);

/**
 * PUT /api/restaurants/me (authenticate)
 *
 * Updates the authenticated owner's restaurant (name, phone, address,
 * logoUrl). The slug is regenerated when the name changes.
 */
export const updateMyRestaurantHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    const { name, phone, address, description, logoUrl } = req.body as {
      name?: string;
      phone?: string | null;
      address?: string | null;
      description?: string | null;
      logoUrl?: string | null;
    };

    const restaurant = await updateMyRestaurant(req.user.id, {
      name,
      phone,
      address,
      description,
      logoUrl,
    });

    successResponse(res, 200, "Restaurant updated successfully", restaurant);
  },
);

/**
 * POST /api/restaurants/me/logo (authenticate, OWNER only)
 *
 * Multipart upload ("logo" file part). The file has already been
 * stored by multer and passed the magic-byte verification middleware.
 * Resolves the caller's own restaurant (principal-scoped), records
 * the file as an application-owned "/uploads/<file>" logoUrl, and only
 * unlinks the previous owned file after the DB update succeeded.
 */
export const uploadMyRestaurantLogoHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    const file = (req as { file?: { path?: string } }).file;
    if (!file?.path) {
      throw new AppError("No image file uploaded", 400);
    }

    // Resolve the caller's own restaurant; a client-supplied id is never
    // trusted.
    const restaurantId = await resolveRestaurantId(req);
    const updated = await uploadRestaurantLogo(restaurantId, file.path);

    successResponse(res, 200, "Restaurant logo updated successfully", updated);
  },
);

/**
 * DELETE /api/restaurants/me/logo (authenticate, OWNER only)
 *
 * Clears the logoUrl (null) and unlinks the previous file if it was an
 * application-owned "/uploads/" path.
 */
export const removeMyRestaurantLogoHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    const restaurantId = await resolveRestaurantId(req);
    const updated = await removeRestaurantLogo(restaurantId);

    successResponse(res, 200, "Restaurant logo removed successfully", updated);
  },
);
