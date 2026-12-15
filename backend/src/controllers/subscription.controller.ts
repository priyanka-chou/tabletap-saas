import type { NextFunction, Request, Response } from "express";
import {
  listPlans,
  getSubscriptionByRestaurantId,
  requestPlanChange,
  getPlanChangeRequestsByRestaurantId,
} from "../services/restaurant.service.js";
import { resolveRestaurantId } from "../utils/requestPrincipal.js";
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
 * status, endsAt, and remaining trial days) with HTTP 200.
 *
 * When the restaurant exists but has no subscription yet, this returns
 * HTTP 200 with `data: null` (not a 404), so browsers don't log a failed
 * request for a normal "not assigned yet" state. A missing restaurant
 * still returns 404 ("Restaurant not found") from the service, and
 * unauthenticated requests still return 401.
 */
export const getMySubscriptionHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    // Phase 17: principal-scoped (a MANAGER may view billing).
    const restaurantId = await resolveRestaurantId(req);
    const subscription = await getSubscriptionByRestaurantId(restaurantId);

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
 * Direct owner-driven plan changes are disabled. A restaurant owner can
 * never activate a paid (or free) plan merely by clicking a button — paid
 * plans are activated only by the platform operator after manual payment
 * verification. Owners submit a request via POST /subscription/request-change
 * instead, which the operator reviews and approves/rejects.
 *
 * Always returns 403 so callers (including older clients) get a clear,
 * consistent answer instead of a 501 in production or a silent switch in
 * development.
 */
export const changeSubscriptionHandler = asyncHandler(
  async (_req: Request, res: Response, _next: NextFunction): Promise<void> => {
    throw new AppError(
      "Direct plan changes are disabled. Paid plans are activated only by " +
        "the platform operator after manual payment verification. Submit a " +
        "plan change request via Checkout instead.",
      403,
    );
  },
);

/**
 * POST /api/subscription/request-change (authenticate)
 *
 * Body: `{ planKey: string, paymentReference?: string }`.
 *
 * Records a PENDING plan-change request for the authenticated owner's
 * restaurant. The subscription is NOT modified — only the super admin can
 * approve it (POST /api/admin/plan-change-requests/:id/approve), after
 * manually verifying the payment received externally (cash / bank transfer).
 */
export const requestPlanChangeHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    const { planKey, paymentReference } = req.body as {
      planKey: string;
      paymentReference?: string;
    };
    if (!planKey || typeof planKey !== "string") {
      throw new AppError("planKey is required", 400);
    }

    const request = await requestPlanChange(req.user.id, {
      planKey,
      paymentReference: paymentReference ?? null,
    });

    successResponse(
      res,
      201,
      "Plan change request submitted. Awaiting super admin approval.",
      request,
    );
  },
);

/**
 * GET /api/subscription/requests (authenticate)
 *
 * Returns the authenticated owner's plan-change requests for their own
 * restaurant, newest first. Restaurant-level isolation: an owner can only
 * see their own requests.
 */
export const getMyPlanChangeRequestsHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    const restaurantId = await resolveRestaurantId(req);
    const requests = await getPlanChangeRequestsByRestaurantId(restaurantId);

    successResponse(
      res,
      200,
      "Plan change requests fetched successfully",
      requests,
    );
  },
);
