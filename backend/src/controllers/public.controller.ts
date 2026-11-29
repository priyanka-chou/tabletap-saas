import type { NextFunction, Request, Response } from "express";

import {
  getPublicMenuBySlug,
  getPublicMenuByQrToken,
  createPublicOrder,
} from "../services/public.service.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

/**
 * Public endpoints — no authentication.
 *
 * These are the customer-facing surface: a diner scans a table's QR code,
 * which points at a URL carrying the table's QR token (and the restaurant
 * slug for readability). The frontend calls these endpoints to render the
 * menu and to place an order.
 *
 * Security: the QR token is the single trusted identifier. The backend
 * resolves the owning restaurant + table from the token, so a customer
 * cannot edit a restaurantId/tableId in the browser and place an order for
 * a different restaurant.
 */

// ─── GET /api/public/menu/:slug ──────────────────────────────────────────
// Backward-compatible slug-based menu fetch (QR URLs still carry the slug).

export const getPublicMenuHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const slug = req.params.slug;
    if (typeof slug !== "string" || slug.trim() === "") {
      throw new AppError("Restaurant slug is required", 400);
    }
    const data = await getPublicMenuBySlug(slug.trim());
    successResponse(res, 200, "Public menu fetched successfully", data);
  },
);

// ─── GET /api/public/qr/:qrToken/menu ───────────────────────────────────
// Resolve the menu + table from a scanned QR token.

export const getPublicMenuByQrHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const qrToken = req.params.qrToken;
    if (typeof qrToken !== "string" || qrToken.trim() === "") {
      throw new AppError("QR token is required", 400);
    }
    const data = await getPublicMenuByQrToken(qrToken.trim());
    successResponse(res, 200, "Public menu fetched successfully", data);
  },
);

// ─── POST /api/public/qr/:qrToken/orders ───────────────────────────────
// Body: { items: [{ menuItemId, quantity }], discount? }
// The table + restaurant are resolved from the QR token in the path, not
// from anything the client could tamper with.

export const createPublicOrderByQrHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const qrToken = req.params.qrToken;
    if (typeof qrToken !== "string" || qrToken.trim() === "") {
      throw new AppError("QR token is required", 400);
    }

    const raw = req.body as {
      items?: unknown;
      discount?: unknown;
    };

    if (!Array.isArray(raw.items) || raw.items.length === 0) {
      throw new AppError("items is required and must be a non-empty array", 400);
    }
    const items = (raw.items as Array<Record<string, unknown>>).map((item, i) => {
      if (
        typeof item.menuItemId !== "string" ||
        typeof item.quantity !== "number" ||
        item.quantity < 1
      ) {
        throw new AppError(
          `items[${i}] must have a menuItemId (string) and quantity (number >= 1)`,
          400,
        );
      }
      return { menuItemId: item.menuItemId, quantity: item.quantity };
    });

    const data = await createPublicOrder(qrToken.trim(), {
      items,
      discount: typeof raw.discount === "number" ? raw.discount : undefined,
    });

    successResponse(res, 201, "Order placed successfully", data.order);
  },
);
