import type { NextFunction, Request, Response } from "express";

import { getDashboard } from "../services/dashboard.service.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

// ─── GET /api/dashboard ──────────────────────────────────────────────────

export const getDashboardHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError("Authentication required", 401);
    }
    const restaurant = await restaurantRepository.findRestaurantByOwnerId(
      userId,
    );
    if (!restaurant) {
      throw new AppError("Restaurant not found", 404);
    }

    const data = await getDashboard(restaurant.id);
    successResponse(res, 200, "Dashboard fetched successfully", data);
  },
);
