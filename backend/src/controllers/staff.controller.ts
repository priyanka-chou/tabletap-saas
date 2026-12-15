import type { NextFunction, Request, Response } from "express";

import {
  getStaff,
  createStaff,
  updateStaff,
  toggleStaffStatus,
  deleteStaff,
  setStaffPassword,
} from "../services/staff.service.js";
import {
  validateCreateStaff,
  validateUpdateStaff,
  validateStaffStatus,
  validateSetStaffPassword,
} from "../validations/staff.validation.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";
import { resolveRestaurantId } from "../utils/requestPrincipal.js";

// ─── Shared helper ────────────────────────────────────────────────────────

async function getRestaurantIdFromRequest(req: Request): Promise<string> {
  // Phase 17: principal-aware resolution (see utils/requestPrincipal.ts).
  // Staff routes are owner-only at the route level; this still resolves
  // correctly for the owner principal.
  return resolveRestaurantId(req);
}

function extractRouteId(raw: string | string[]): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError("Invalid staff id", 400);
  }
  return raw;
}

// ─── GET /api/staff ──────────────────────────────────────────────────────

export const getStaffHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const staff = await getStaff(restaurantId);
    successResponse(res, 200, "Staff fetched successfully", staff);
  },
);

// ─── POST /api/staff ─────────────────────────────────────────────────────

export const createStaffHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const data = validateCreateStaff(req.body);
    const member = await createStaff(restaurantId, data);
    successResponse(res, 201, "Staff member created successfully", member);
  },
);

// ─── PATCH /api/staff/:id ────────────────────────────────────────────────

export const updateStaffHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const data = validateUpdateStaff(req.body);
    const member = await updateStaff(restaurantId, id, data);
    successResponse(res, 200, "Staff member updated successfully", member);
  },
);

// ─── PATCH /api/staff/:id/status ────────────────────────────────────────

export const toggleStaffStatusHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const { status } = validateStaffStatus(req.body);
    const member = await toggleStaffStatus(restaurantId, id, status);
    successResponse(res, 200, "Staff status updated", member);
  },
);

// ─── POST /api/staff/:id/password (owner-initiated reset, Phase 17) ──────

export const setStaffPasswordHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const { password } = validateSetStaffPassword(req.body);
    const member = await setStaffPassword(restaurantId, id, password);
    successResponse(res, 200, "Staff password updated successfully", member);
  },
);

// ─── DELETE /api/staff/:id ───────────────────────────────────────────────

export const deleteStaffHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const result = await deleteStaff(restaurantId, id);
    successResponse(res, 200, "Staff member deleted successfully", result);
  },
);
