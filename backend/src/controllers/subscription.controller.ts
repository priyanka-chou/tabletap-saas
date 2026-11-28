import type { NextFunction, Request, Response } from "express";
import {
  listPlans,
  getMySubscription,
  changeSubscription,
} from "../services/restaurant.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";
import { AppError } from "../error/AppError.js";

/**
 * GET /api/plans (public)
 *
 * Returns every plan in the catalog, ordered by price.
 */
export const listPlansHandler = asyncHandler(
  async (_req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const plans = await listPlans();

    successResponse(res, 200, "Plans fetched successfully", plans);
  },
);

/**
 * GET /api/subscription (authenticate)
 *
 * Returns the authenticated owner's current subscription view (plan,
 * status, endsAt, and remaining trial days).
 */
export const getMySubscriptionHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    const subscription = await getMySubscription(req.user.id);

    successResponse(
      res,
      200,
      "Subscription fetched successfully",
      subscription,
    );
  },
);

/**
 * POST /api/subscription/change (authenticate)
 *
 * Body: `{ planKey: string }`.
 *
 * Switches the owner's subscription to the requested plan. Payment is not
 * wired up yet, so production returns 501 and development switches the
 * plan directly (see restaurant.service.changeSubscription).
 */
export const changeSubscriptionHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    const { planKey } = req.body as { planKey: string };
    if (!planKey || typeof planKey !== "string") {
      throw new AppError("planKey is required", 400);
    }

    const subscription = await changeSubscription(req.user.id, planKey);

    successResponse(res, 200, "Subscription updated successfully", subscription);
  },
);
