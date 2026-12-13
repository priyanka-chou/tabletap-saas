import type { NextFunction, Request, Response } from "express";
import { unlinkSync } from "fs";

import {
  getMenuItems,
  createMenuItem,
  updateMenuItem,
  deleteMenuItem,
  updateMenuItemAvailability,
  type DeleteMenuItemResult,
} from "../services/menu.service.js";
import {
  validateCreateMenuItem,
  validateUpdateMenuItem,
} from "../validations/menu.validation.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

// ─── Shared helper ────────────────────────────────────────────────────────

/**
 * Resolve the authenticated user's restaurant id, throwing 404 when the
 * user has no restaurant yet.
 *
 * Every menu operation is scoped to the caller's own restaurant — the id
 * is never trusted from the request body. This mirrors the pattern in
 * `restaurant.controller.ts`, where the user id is read from `req.user`
 * (populated by the `authenticate` middleware) and the restaurant is
 * looked up via `restaurantRepository.findRestaurantByOwnerId`.
 */
async function getRestaurantIdFromRequest(
  req: Request,
): Promise<string> {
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

/**
 * Extract the route param `id` from Express. Express 5 types `req.params.id`
 * as `string | string[]` (the array case only occurs for wildcards), so a
 * non-string is a malformed request and must be rejected.
 */
function extractRouteId(raw: string | string[]): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError("Invalid menu item id", 400);
  }
  return raw;
}

// ─── GET /api/menu ────────────────────────────────────────────────────────

/**
 * GET /api/menu (authenticate)
 *
 * Returns every menu item that belongs to the authenticated user's
 * restaurant. No query params — the ownership boundary is the caller's
 * restaurant, not a search filter.
 */
export const getMenuItemsHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);

    const items = await getMenuItems(restaurantId);

    successResponse(res, 200, "Menu items fetched successfully", items);
  },
);

// ─── POST /api/menu ───────────────────────────────────────────────────────

/**
 * POST /api/menu (authenticate, multipart/form-data)
 *
 * Creates a new menu item. The request body is already parsed by multer
 * (wired up in `menu.routes.ts`) — text fields arrive as strings and the
 * `image` file (if any) is stored on disk. This handler:
 *
 * 1. Resolves the caller's restaurant.
 * 2. Validates + normalises the body via `validateCreateMenuItem`.
 * 3. Computes `imageUrl`: prefer the uploaded file's `/uploads/<name>`
 *    path when present, otherwise fall back to the `imageUrl` string the
 *    client supplied.
 * 4. Delegates to the service, which writes the row.
 */
/**
 * Remove a just-uploaded file after a failed create/update so a rejected
 * request never leaves an orphan on disk (multer has already written it
 * by the time validation runs).
 */
function removeUploadedFileOnError(req: Request): void {
  const uploaded = (req as { file?: { path?: string } }).file;
  if (uploaded?.path) {
    try {
      unlinkSync(uploaded.path);
    } catch {
      // Best-effort cleanup — the original error is what matters.
    }
  }
}

export const createMenuItemHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    try {
      const restaurantId = await getRestaurantIdFromRequest(req);

      const data = validateCreateMenuItem(req.body);

      const uploaded = (req as { file?: { filename?: string } }).file;
      const imageUrl = uploaded?.filename
        ? `/uploads/${uploaded.filename}`
        : data.imageUrl;

      const item = await createMenuItem(restaurantId, { ...data, imageUrl });

      successResponse(res, 201, "Menu item created successfully", item);
    } catch (err) {
      removeUploadedFileOnError(req);
      throw err;
    }
  },
);

// ─── PATCH /api/menu/:id ─────────────────────────────────────────────────

/**
 * PATCH /api/menu/:id (authenticate, multipart/form-data or JSON)
 *
 * Updates an existing menu item. The body may contain any subset of the
 * updatable fields — including a single-field availability toggle:
 *
 *   PATCH /api/menu/:id
 *   { "available": false }
 *
 * or a richer edit:
 *
 *   PATCH /api/menu/:id
 *   { "name": "Paneer Tikka", "price": 280, "image": <file> }
 *
 * When both an `image` file and a textual `imageUrl` are supplied, the
 * uploaded file wins (the new `/uploads/<name>` path replaces the old URL).
 */
export const updateMenuItemHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    try {
      const restaurantId = await getRestaurantIdFromRequest(req);
      const id = extractRouteId(req.params.id);

      const data = validateUpdateMenuItem(req.body);

      const uploaded = (req as { file?: { filename?: string } }).file;
      if (uploaded?.filename) {
        data.imageUrl = `/uploads/${uploaded.filename}`;
      }

      const item = await updateMenuItem(restaurantId, id, data);

      successResponse(res, 200, "Menu item updated successfully", item);
    } catch (err) {
      removeUploadedFileOnError(req);
      throw err;
    }
  },
);

// ─── Availability-only PATCH helper ─────────────────────────────────────

/**
 * Convenience wrapper for the inline "Available" switch in MenuPage.
 *
 * The client sends a JSON `{ available: boolean }` body. This handler
 * skips the full validator (a single boolean is all we need) and calls
 * the service's fast-path `updateMenuItemAvailability`.
 */
export const toggleMenuItemAvailabilityHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);

    // The toggle endpoint accepts a JSON `{ available: boolean }` body.
    // Multipart (multer) would stringify it to "true"/"false", so coerce
    // both shapes before validating. Reject any other string instead of
    // silently treating it as false.
    const rawAvailable = req.body.available;
    let available: unknown = rawAvailable;
    if (typeof rawAvailable === "string") {
      const lower = rawAvailable.trim().toLowerCase();
      if (lower === "true") available = true;
      else if (lower === "false") available = false;
      else available = undefined;
    }
    if (typeof available !== "boolean") {
      throw new AppError("available must be a boolean", 400);
    }

    const item = await updateMenuItemAvailability(restaurantId, id, available);

    successResponse(res, 200, "Menu item availability updated", item);
  },
);

// ─── DELETE /api/menu/:id ────────────────────────────────────────────────

/**
 * DELETE /api/menu/:id (authenticate)
 *
 * Deletes the menu item. The service enforces ownership; the handler just
 * forwards the result into the standard success envelope.
 */
export const deleteMenuItemHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);

    const result: DeleteMenuItemResult = await deleteMenuItem(
      restaurantId,
      id,
    );

    successResponse(res, 200, "Menu item deleted successfully", result);
  },
);
