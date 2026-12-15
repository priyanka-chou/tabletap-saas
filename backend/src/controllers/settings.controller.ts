import type { NextFunction, Request, Response } from "express";

import {
  getRestaurantSettings,
  updateRestaurantSettings,
} from "../services/restaurant-settings.service.js";
import { validateRestaurantSettings } from "../validations/restaurant.validation.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";
import { resolveRestaurantId } from "../utils/requestPrincipal.js";

// ─── Shared helper ────────────────────────────────────────────────────────

async function getRestaurantIdFromRequest(req: Request): Promise<string> {
  // Phase 17: principal-aware resolution (see utils/requestPrincipal.ts).
  return resolveRestaurantId(req);
}

// ─── GET /api/restaurants/me/settings ────────────────────────────────────

export const getRestaurantSettingsHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const settings = await getRestaurantSettings(restaurantId);
    successResponse(res, 200, "Settings fetched successfully", settings);
  },
);

// ─── PUT /api/restaurants/me/settings ────────────────────────────────────

export const updateRestaurantSettingsHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const { settings, operatingHours } = validateRestaurantSettings(req.body);
    const view = await updateRestaurantSettings(
      restaurantId,
      settings,
      operatingHours,
    );
    successResponse(res, 200, "Settings updated successfully", view);
  },
);
