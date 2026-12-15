import type { Request } from "express";

import { AppError } from "../error/AppError.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";

/**
 * Resolve the caller's restaurant from the authenticated principal
 * (Phase 17). Staff principals carry their server-verified restaurantId
 * (resolved from the Staff row in `authenticate`); owner principals use
 * it when known and fall back to the owner lookup — which preserves the
 * pre-Phase-17 behaviour for the super admin (whose restaurant lookup
 * `authenticate` intentionally skips) and mid-signup owners.
 *
 * Never trusts a restaurantId from request data.
 */
export async function resolveRestaurantId(req: Request): Promise<string> {
  if (req.principal?.restaurantId) {
    return req.principal.restaurantId;
  }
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
