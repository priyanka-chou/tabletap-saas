import type { NextFunction, Request, Response } from "express";

import { getDashboard } from "../services/dashboard.service.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";
import { resolveRestaurantId } from "../utils/requestPrincipal.js";

// ─── GET /api/dashboard ──────────────────────────────────────────────────

export const getDashboardHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    // Phase 17: principal-aware resolution (owner or staff restaurant).
    const restaurantId = await resolveRestaurantId(req);

    const data = await getDashboard(restaurantId);
    successResponse(res, 200, "Dashboard fetched successfully", data);
  },
);
