import type { NextFunction, Request, Response } from "express";

import {
  getTables,
  createTable,
  updateTable,
  updateTableStatus,
  regenerateTableQr,
  deleteTable,
} from "../services/tables.service.js";
import {
  validateCreateTable,
  validateUpdateTable,
  validateTableStatus,
} from "../validations/tables.validation.js";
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

function extractRouteId(raw: string | string[]): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError("Invalid table id", 400);
  }
  return raw;
}

// ─── GET /api/tables ─────────────────────────────────────────────────────

export const getTablesHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const tables = await getTables(restaurantId);
    successResponse(res, 200, "Tables fetched successfully", tables);
  },
);

// ─── POST /api/tables ────────────────────────────────────────────────────

export const createTableHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const data = validateCreateTable(req.body);
    const table = await createTable(restaurantId, data);
    successResponse(res, 201, "Table created successfully", table);
  },
);

// ─── PATCH /api/tables/:id ──────────────────────────────────────────────

export const updateTableHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const data = validateUpdateTable(req.body);
    const table = await updateTable(restaurantId, id, data);
    successResponse(res, 200, "Table updated successfully", table);
  },
);

// ─── PATCH /api/tables/:id/status ───────────────────────────────────────

export const updateTableStatusHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const { status } = validateTableStatus(req.body);
    const table = await updateTableStatus(restaurantId, id, status);
    successResponse(res, 200, "Table status updated", table);
  },
);

// ─── POST /api/tables/:id/regenerate-qr ─────────────────────────────────

export const regenerateTableQrHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const table = await regenerateTableQr(restaurantId, id);
    successResponse(res, 200, "Table QR token regenerated", table);
  },
);

// ─── DELETE /api/tables/:id ─────────────────────────────────────────────

export const deleteTableHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const result = await deleteTable(restaurantId, id);
    successResponse(res, 200, "Table deleted successfully", result);
  },
);
