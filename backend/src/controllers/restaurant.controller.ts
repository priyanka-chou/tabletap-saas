import type { NextFunction, Request, Response } from "express";
import {
  getMyRestaurant,
  updateMyRestaurant,
} from "../services/restaurant.service.js";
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

    const restaurant = await getMyRestaurant(req.user.id);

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

    const { name, phone, address, logoUrl } = req.body as {
      name?: string;
      phone?: string | null;
      address?: string | null;
      logoUrl?: string | null;
    };

    const restaurant = await updateMyRestaurant(req.user.id, {
      name,
      phone,
      address,
      logoUrl,
    });

    successResponse(res, 200, "Restaurant updated successfully", restaurant);
  },
);
