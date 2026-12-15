import type { NextFunction, Request, Response } from "express";

import {
  getOrders,
  getOrdersPage,
  getOrder,
  createOrder,
  updateOrderStatus,
} from "../services/orders.service.js";
import {
  validateCreateOrder,
  validateUpdateOrderStatus,
} from "../validations/orders.validation.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";
import { resolveRestaurantId } from "../utils/requestPrincipal.js";

// ─── Shared helper ────────────────────────────────────────────────────────

async function getRestaurantIdFromRequest(req: Request): Promise<string> {
  // Phase 17: principal-aware resolution (staff restaurantId first,
  // owner lookup fallback) — see utils/requestPrincipal.ts.
  return resolveRestaurantId(req);
}

function extractRouteId(raw: string | string[]): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError("Invalid order id", 400);
  }
  return raw;
}

// ─── GET /api/orders ─────────────────────────────────────────────────────
// Query params:
//   status   (optional)  — filter by a single order status
//   limit    (optional)  — cap the result set (non-paginated list)
//   page     (optional)  — 1-based page number (paginated mode)
//   pageSize (optional)  — items per page (paginated mode)
//   from/to  (optional)  — ISO date filter on placedAt
//
// Shape:
//   - Without `page`/`pageSize`: `data` is a bare `Order[]` (unchanged,
//     so existing consumers like KitchenPage keep working).
//   - With `page` or `pageSize`: `data` is
//     `{ orders: Order[], pagination: { page, pageSize, total, totalPages } }`.
//
// A `from`/`to` filter applies to both shapes.

function parseOptionalDate(raw: string | undefined, field: string): Date | undefined {
  if (raw === undefined || raw === "") return undefined;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    throw new AppError(`${field} must be a valid ISO date`, 400);
  }
  return d;
}

/** Hard cap for any single orders-list response (paginated or `limit`). */
const MAX_ORDERS_PAGE_SIZE = 100;

function parsePositiveInt(raw: string | undefined, field: string): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new AppError(`${field} must be a positive integer`, 400);
  }
  return n;
}

export const getOrdersHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const query = req.query as Record<string, string | undefined>;

    const status = query.status;
    const from = parseOptionalDate(query.from, "from");
    const to = parseOptionalDate(query.to, "to");

    // Paginated mode when either page or pageSize is supplied.
    const page = parsePositiveInt(query.page, "page");
    const pageSize = parsePositiveInt(query.pageSize, "pageSize");
    const wantsPagination = page !== undefined || pageSize !== undefined;

    if (wantsPagination) {
      const result = await getOrdersPage(restaurantId, {
        status,
        page: page ?? 1,
        // Default 20 preserved; oversized requests capped at the max so a
        // client cannot pull unbounded result sets in one response. The
        // envelope reports this effective (capped) pageSize.
        pageSize: Math.min(pageSize ?? 20, MAX_ORDERS_PAGE_SIZE),
        from,
        to,
      });
      successResponse(
        res,
        200,
        "Orders fetched successfully",
        { orders: result.orders, pagination: result.pagination },
      );
      return;
    }

    // Non-paginated list (existing behavior, now also supports date filters).
    // The same effective cap applies here as to paginated pageSize: an
    // omitted limit defaults to the cap instead of returning unbounded rows.
    const rawLimit = parsePositiveInt(query.limit, "limit");
    const orders = await getOrders(restaurantId, {
      status,
      limit: Math.min(rawLimit ?? MAX_ORDERS_PAGE_SIZE, MAX_ORDERS_PAGE_SIZE),
      from,
      to,
    });
    successResponse(res, 200, "Orders fetched successfully", orders);
  },
);

// ─── GET /api/orders/:id ─────────────────────────────────────────────────

export const getOrderHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const order = await getOrder(restaurantId, id);
    successResponse(res, 200, "Order fetched successfully", order);
  },
);

// ─── POST /api/orders ────────────────────────────────────────────────────

export const createOrderHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const data = validateCreateOrder(req.body);
    const order = await createOrder(restaurantId, data);
    successResponse(res, 201, "Order created successfully", order);
  },
);

// ─── PATCH /api/orders/:id/status ───────────────────────────────────────

export const updateOrderStatusHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = extractRouteId(req.params.id);
    const data = validateUpdateOrderStatus(req.body);
    const actor = req.principal
      ? {
          kind: req.principal.kind,
          staffRole: req.principal.staffRole,
        }
      : undefined;
    const order = await updateOrderStatus(restaurantId, id, data, actor);
    successResponse(res, 200, "Order status updated", order);
  },
);
