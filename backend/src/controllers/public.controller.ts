import type { NextFunction, Request, Response } from "express";

import {
  getPublicMenuBySlug,
  createPublicOrder,
} from "../services/public.service.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

/**
 * Public endpoints — no authentication.
 *
 * These are the customer-facing surface: a diner scans a QR code that
 * points at /customer/menu?slug=<restaurant-slug>&table=<n>. The frontend
 * calls these endpoints to render the menu and create an order.
 */

// ─── GET /api/public/menu/:slug ──────────────────────────────────────────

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

// ─── POST /api/public/menu/:slug/orders ─────────────────────────────────
// Body: { tableNumber: number, items: [{ menuItemId, quantity }],
//        taxRate?, discount? }

export const createPublicOrderHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const slug = req.params.slug;
    if (typeof slug !== "string" || slug.trim() === "") {
      throw new AppError("Restaurant slug is required", 400);
    }

    const raw = req.body as {
      tableNumber?: unknown;
      items?: unknown;
      taxRate?: unknown;
      discount?: unknown;
    };

    if (typeof raw.tableNumber !== "number" || raw.tableNumber < 1) {
      throw new AppError("tableNumber must be a positive integer", 400);
    }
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

    const data = await createPublicOrder(slug.trim(), {
      tableNumber: raw.tableNumber,
      items,
      taxRate: typeof raw.taxRate === "number" ? raw.taxRate : undefined,
      discount: typeof raw.discount === "number" ? raw.discount : undefined,
    });

    successResponse(res, 201, "Order placed successfully", data.order);
  },
);
