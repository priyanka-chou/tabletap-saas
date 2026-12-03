import type { NextFunction, Request, Response } from "express";

import {
  listRestaurantsAdmin,
  getRestaurantAdmin,
  setRestaurantStatus,
  listSubscriptionsAdmin,
  getPlatformActivity,
} from "../services/admin.service.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

// ─── Shared helpers ────────────────────────────────────────────────────────

function extractRouteId(raw: string | string[]): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError("Invalid restaurant id", 400);
  }
  return raw;
}

// ─── GET /api/admin/restaurants ──────────────────────────────────────────

export const listRestaurantsAdminHandler = asyncHandler(
  async (_req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurants = await listRestaurantsAdmin();
    successResponse(
      res,
      200,
      "Restaurants fetched successfully",
      restaurants,
    );
  },
);

// ─── GET /api/admin/restaurants/:id ──────────────────────────────────────

export const getRestaurantAdminHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const id = extractRouteId(req.params.id);
    const restaurant = await getRestaurantAdmin(id);
    successResponse(res, 200, "Restaurant fetched successfully", restaurant);
  },
);

// ─── PATCH /api/admin/restaurants/:id/status ─────────────────────────────

export const setRestaurantStatusHandler = asyncHandler(
  async (
    req: Request,
    res: Response,
    _next: NextFunction,
  ): Promise<void> => {
    const id = extractRouteId(req.params.id);
    const body = req.body as { status?: unknown };
    if (body.status !== "Active" && body.status !== "Suspended") {
      throw new AppError(
        "status must be 'Active' or 'Suspended'",
        400,
      );
    }
    const restaurant = await setRestaurantStatus(id, body.status);
    successResponse(
      res,
      200,
      `Restaurant ${body.status === "Active" ? "re-enabled" : "suspended"}`,
      restaurant,
    );
  },
);

// ─── GET /api/admin/subscriptions ────────────────────────────────────────

export const listSubscriptionsAdminHandler = asyncHandler(
  async (_req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const subs = await listSubscriptionsAdmin();
    successResponse(
      res,
      200,
      "Subscriptions fetched successfully",
      subs,
    );
  },
);

// ─── GET /api/admin/activity ─────────────────────────────────────────────

export const getPlatformActivityHandler = asyncHandler(
  async (_req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const activity = await getPlatformActivity();
    successResponse(
      res,
      200,
      "Platform activity fetched successfully",
      activity,
    );
  },
);
