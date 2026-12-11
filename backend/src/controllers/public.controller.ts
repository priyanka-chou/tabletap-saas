import type { NextFunction, Request, Response } from "express";

import {
  getPublicMenuBySlug,
  getPublicMenuByQrToken,
  createPublicOrder,
  getPublicOrderByTrackingToken,
  cancelPublicOrderByTrackingToken,
  cancelPublicOrderItemByTrackingToken,
} from "../services/public.service.js";
import {
  validatePublicOrderItems,
  validatePublicOrderKey,
  validatePublicOrderDiscount,
  validatePublicOrderTrackingToken,
} from "../validations/orders.validation.js";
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
// Body: { items: [{ menuItemId, quantity }], orderKey? }
// The table + restaurant are resolved from the QR token in the path, not
// from anything the client could tamper with.
//
// Public customers may NOT apply a discount: there is no server-side
// coupon flow. A non-zero `discount` is rejected explicitly rather than
// trusted, so a manipulated request cannot produce a free/zero-total order.

export const createPublicOrderByQrHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const qrToken = req.params.qrToken;
    if (typeof qrToken !== "string" || qrToken.trim() === "") {
      throw new AppError("QR token is required", 400);
    }

    const raw = req.body as {
      items?: unknown;
      discount?: unknown;
      orderKey?: unknown;
    };

    // Validate items via the shared public-order validator (enforces
    // integer >= 1, per-item cap, and total cap). Throws 400 on violation.
    const items = validatePublicOrderItems(raw.items);

    // orderKey (idempotency) — when present, it must be a 16–64 character
    // opaque token. A malformed/short key is rejected (400) rather than
    // silently dropped, so a client cannot probe using a guessable key.
    const orderKey = validatePublicOrderKey(raw.orderKey);

    // Reject any client-supplied discount. The returned value is always 0;
    // the service also hard-codes the persisted discount to 0.
    validatePublicOrderDiscount(raw.discount);

    const data = await createPublicOrder(qrToken.trim(), {
      items,
      orderKey,
    });

    successResponse(res, 201, "Order placed successfully", {
      ...data.order,
      trackingToken: data.trackingToken,
    });
  },
);

// ─── POST /api/public/orders/track ──────────────────────────────────────
// Body: { token }
//
// Login-free order tracking. The token is a high-entropy bearer capability:
// the caller can read exactly the order it was issued for and nothing else.
// The token is sent in the body (not the URL) so it does not leak into server
// access logs. Malformed and unknown tokens both return the same generic 404.

export const trackPublicOrderHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const raw = req.body as { token?: unknown } | null | undefined;
    const token = validatePublicOrderTrackingToken(
      raw && typeof raw === "object" ? raw.token : undefined,
    );

    const data = await getPublicOrderByTrackingToken(token);

    // Never let a shared cache or browser proxy store a personal order state
    // or associate it with the tracking link.
    res.setHeader("Cache-Control", "no-store");
    successResponse(res, 200, "Order tracking fetched successfully", data);
  },
);

// ─── POST /api/public/orders/cancel ───────────────────────────────────────
// Body: { token }
//
// Customer cancellation of their own order, authorized by the same bearer
// tracking token as the tracking endpoint. Only orders still in "New" can
// be cancelled; the service enforces that atomically (409 otherwise), so a
// concurrent kitchen status change cannot be bypassed.

export const cancelPublicOrderHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const raw = req.body as { token?: unknown } | null | undefined;
    const token = validatePublicOrderTrackingToken(
      raw && typeof raw === "object" ? raw.token : undefined,
    );

    const data = await cancelPublicOrderByTrackingToken(token);

    res.setHeader("Cache-Control", "no-store");
    successResponse(res, 200, "Order cancelled successfully", data);
  },
);

// ─── POST /api/public/orders/cancel-item ──────────────────────────────────
// Body: { token, itemId }
//
// Customer cancellation of ONE line item, authorized by the same bearer
// tracking token. Only allowed while the parent order is still "New" and
// the item is still Active (enforced atomically in the service).

export const cancelPublicOrderItemHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const raw = req.body as { token?: unknown; itemId?: unknown } | null | undefined;
    const token = validatePublicOrderTrackingToken(
      raw && typeof raw === "object" ? raw.token : undefined,
    );
    const itemId =
      raw && typeof raw === "object" && typeof raw.itemId === "string"
        ? raw.itemId.trim()
        : "";
    if (!itemId) {
      throw new AppError("itemId is required", 400);
    }

    const data = await cancelPublicOrderItemByTrackingToken(token, itemId);

    res.setHeader("Cache-Control", "no-store");
    successResponse(res, 200, "Item cancelled successfully", data);
  },
);
