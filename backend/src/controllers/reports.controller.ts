import type { NextFunction, Request, Response } from "express";

import { getReports } from "../services/reports.service.js";
import { validateReportsQuery } from "../validations/reports.validation.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

// ─── GET /api/reports ────────────────────────────────────────────────────
// Query params: range (Today | 7 Days | 30 Days | Custom) or from + to.

export const getReportsHandler = asyncHandler(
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

    const query = req.query as Record<string, unknown>;
    const range = validateReportsQuery(query);
    const data = await getReports(restaurant.id, range);
    successResponse(res, 200, "Reports fetched successfully", data);
  },
);
