import type { NextFunction, Request, Response } from "express";
import type { PlanChangeRequestStatus } from "../generated/prisma/client.js";

import {
  listRestaurantsAdmin,
  getRestaurantAdmin,
  setRestaurantStatus,
  listSubscriptionsAdmin,
  getPlatformActivity,
  assignRestaurantPlan,
  listPlanChangeRequests,
  approvePlanChangeRequest,
  rejectPlanChangeRequest,
} from "../services/admin.service.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

// ─── Shared helpers ────────────────────────────────────────────────────────
export const ALLOWED_STATUSES = ["Active", "Suspended"] as const;

function extractRouteId(raw: string | string[]): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError("Invalid restaurant id", 400);
  }
  return raw;
}

function parseIntParam(
  raw: unknown,
  fallback: number,
  max?: number,
): number {
  if (raw === undefined || raw === null || raw === "") {
    return fallback;
  }
  // Strict integer syntax: "12" ok, "1.5" / "abc" / "-1" / "1e3" rejected.
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    throw new AppError("must be a positive integer", 400);
  }
  const n = Number.parseInt(raw, 10);
  if (max !== undefined && n > max) {
    throw new AppError(`must be at most ${max}`, 400);
  }
  return n;
}

function parsePageLimit(
  page?: unknown,
  limit?: unknown,
): { page: number; limit: number } {
  const pageNum = parseIntParam(page, 1);
  const limitNum = parseIntParam(limit, 20, 100);

  if (pageNum < 1) {
    throw new AppError("page must be a positive integer", 400);
  }
  if (limitNum < 1 || limitNum > 100) {
    throw new AppError("limit must be between 1 and 100", 400);
  }
  return { page: pageNum, limit: limitNum };
}

function parseSearchStatus(req: Request): {
  search?: string;
  status?: "Active" | "Suspended";
} {
  const search = req.query.search;
  const status = req.query.status;

  if (search !== undefined && typeof search !== "string") {
    throw new AppError("search must be a string", 400);
  }
  if (status !== undefined && !ALLOWED_STATUSES.includes(status as "Active" | "Suspended")) {
    throw new AppError("status must be 'Active' or 'Suspended'", 400);
  }

  const trimmedSearch =
    typeof search === "string" ? search.trim() : "";

  return {
    ...(trimmedSearch !== "" ? { search: trimmedSearch } : {}),
    ...(typeof status === "string" ? { status: status as "Active" | "Suspended" } : {}),
  };
}

// ─── GET /api/admin/restaurants ──────────────────────────────────────────

export const listRestaurantsAdminHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { search, status } = parseSearchStatus(req);
    const { page, limit } = parsePageLimit(req.query.page, req.query.limit);

    const result = await listRestaurantsAdmin({ search, status, page, limit });

    successResponse(res, 200, "Restaurants fetched successfully", result);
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

// ─── POST /api/admin/restaurants/:id/plan ───────────────────────────────

export const assignRestaurantPlanHandler = asyncHandler(
  async (
    req: Request,
    res: Response,
    _next: NextFunction,
  ): Promise<void> => {
    const id = extractRouteId(req.params.id);
    const body = req.body as { planKey?: unknown };
    if (typeof body.planKey !== "string" || body.planKey.trim() === "") {
      throw new AppError("planKey is required and must be a non-empty string", 400);
    }
    const { subscription } = await assignRestaurantPlan(id, body.planKey.trim());
    successResponse(
      res,
      200,
      "Restaurant plan assigned successfully",
      subscription,
    );
  },
);

// ─── GET /api/admin/plan-change-requests ────────────────────────────────

export const listPlanChangeRequestsHandler = asyncHandler(
  async (
    req: Request,
    res: Response,
    _next: NextFunction,
  ): Promise<void> => {
    const status = req.query.status;
    const requests = await listPlanChangeRequests(
      typeof status === "string" ? { status: status as PlanChangeRequestStatus } : undefined,
    );
    successResponse(
      res,
      200,
      "Plan change requests fetched successfully",
      requests,
    );
  },
);

// ─── POST /api/admin/plan-change-requests/:id/approve ───────────────────

export const approvePlanChangeRequestHandler = asyncHandler(
  async (
    req: Request,
    res: Response,
    _next: NextFunction,
  ): Promise<void> => {
    const id = extractRouteId(req.params.id);
    const body = req.body as { adminNote?: string | null };
    const result = await approvePlanChangeRequest(id, {
      reviewedBy: (req.user as { email?: string } | undefined)?.email ?? "",
      adminNote: body.adminNote ?? null,
    });
    successResponse(
      res,
      200,
      "Plan change request approved and plan activated",
      { request: result.request, subscription: result.subscription },
    );
  },
);

// ─── POST /api/admin/plan-change-requests/:id/reject ────────────────────

export const rejectPlanChangeRequestHandler = asyncHandler(
  async (
    req: Request,
    res: Response,
    _next: NextFunction,
  ): Promise<void> => {
    const id = extractRouteId(req.params.id);
    const body = req.body as { adminNote?: string | null };
    const request = await rejectPlanChangeRequest(id, {
      reviewedBy: (req.user as { email?: string } | undefined)?.email ?? "",
      adminNote: body.adminNote ?? "",
    });
    successResponse(
      res,
      200,
      "Plan change request rejected",
      request,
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
