import type { NextFunction, Request, Response } from "express";

import {
  getStaff,
  createStaff,
  updateStaff,
  toggleStaffStatus,
  deleteStaff,
} from "../services/staff.service.js";
import {
  validateCreateStaff,
  validateUpdateStaff,
  validateStaffStatus,
} from "../validations/staff.validation.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

// ─── Shared helper ────────────────────────────────────────────────────────

async function getRestaurantIdFromRequest(req: Request): Promise<string> {
  const userId = req.user?.id;
  if (!userId) {
    throw new AppError("Authentication required", 401);
  }
  const restaurant = await restaurantRepository.findRestaurantByOwnerId(userId);
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }
  return restaurant.id;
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

// ─── DELETE /api/staff/:id ───────────────────────────────────────────────

export const deleteStaffHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const result = await deleteStaff(restaurantId, id);
    successResponse(res, 200, "Staff member deleted successfully", result);
  },
);
