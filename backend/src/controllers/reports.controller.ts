import type { NextFunction, Request, Response } from "express";

import { getReports } from "../services/reports.service.js";
import { validateReportsQuery } from "../validations/reports.validation.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";
import { resolveRestaurantId } from "../utils/requestPrincipal.js";

// ─── GET /api/reports ────────────────────────────────────────────────────
// Query params: range (Today | 7 Days | 30 Days | Custom) or from + to.

export const getReportsHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    // Phase 17: principal-aware resolution (route is OWNER/MANAGER only).
    const restaurantId = await resolveRestaurantId(req);

    const query = req.query as Record<string, unknown>;
    const range = validateReportsQuery(query);
    const data = await getReports(restaurantId, range);
    successResponse(res, 200, "Reports fetched successfully", data);
  },
);
