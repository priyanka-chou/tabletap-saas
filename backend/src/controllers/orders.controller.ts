import type { NextFunction, Request, Response } from "express";

import {
  getOrders,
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
    throw new AppError("Invalid order id", 400);
  }
  return raw;
}

// ─── GET /api/orders ─────────────────────────────────────────────────────
// Query params: status (optional), limit (optional).

export const getOrdersHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const query = req.query as Record<string, string | undefined>;
    const orders = await getOrders(restaurantId, {
      status: query.status,
      limit: query.limit ? Number(query.limit) : undefined,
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
    const order = await updateOrderStatus(restaurantId, id, data);
    successResponse(res, 200, "Order status updated", order);
  },
);
