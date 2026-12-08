
import type { Request, Response } from "express";

import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

import {
  getNotifications,
  getUnreadNotificationCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from "../services/notification.service.js";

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

function parsePositiveInt(
  raw: string | undefined,
  field: string,
): number | undefined {
  if (raw === undefined || raw === "") return undefined;

  const value = Number(raw);

  if (!Number.isInteger(value) || value < 1) {
    throw new AppError(`${field} must be a positive integer`, 400);
  }

  return value;
}

// GET /api/notifications
export const getNotificationsHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const query = req.query as Record<string, string | undefined>;

    const page = parsePositiveInt(query.page, "page") ?? 1;
    const pageSize = parsePositiveInt(query.pageSize, "pageSize") ?? 20;

    if (pageSize > 100) {
      throw new AppError("pageSize cannot exceed 100", 400);
    }

    const result = await getNotifications(restaurantId, page, pageSize);

    successResponse(res, 200, "Notifications fetched successfully", {
      notifications: result.notifications,
      pagination: {
        page,
        pageSize,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / pageSize)),
      },
    });
  },
);

// GET /api/notifications/unread-count
export const getUnreadCountHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const count = await getUnreadNotificationCount(restaurantId);

    successResponse(res, 200, "Unread count fetched successfully", {
      count,
    });
  },
);

// PATCH /api/notifications/:id/read
export const markNotificationReadHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const id = req.params.id;

    if (typeof id !== "string" || !id.trim()) {
      throw new AppError("Invalid notification id", 400);
    }

    const notification = await markNotificationAsRead(restaurantId, id);

    if (!notification) {
      throw new AppError("Notification not found", 404);
    }

    successResponse(res, 200, "Notification marked as read", notification);
  },
);

// PATCH /api/notifications/read-all
export const markAllNotificationsReadHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const restaurantId = await getRestaurantIdFromRequest(req);
    const updatedCount = await markAllNotificationsAsRead(restaurantId);

    successResponse(res, 200, "All notifications marked as read", {
      updatedCount,
    });
  },
);
