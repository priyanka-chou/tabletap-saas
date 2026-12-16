import { prisma } from "../config/prisma.js";
import type { Restaurant } from "../generated/prisma/client.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { menuRepository } from "../repositories/menu.repository.js";
import { AppError } from "../error/AppError.js";
import type {
  RestaurantSettingsInput,
  OperatingHoursInput,
} from "../validations/restaurant.validation.js";
import { normalizeOperatingHours } from "./operatingHours.service.js";

/**
 * Restaurant settings service — reads and writes the JSON settings column
 * on the Restaurant row.
 *
 * Settings are stored as a free-form JSON blob so the UI can add new
 * preferences without a schema migration. The validator only checks the
 * known keys; unknown keys pass through.
 */

export interface RestaurantSettingsView {
  settings: Record<string, unknown> | null;
  /** Canonical weekly schedule (Phase 18), or null = always open. */
  operatingHours: import("./operatingHours.service.js").NormalizedOperatingHours | null;
}

/**
 * Return the current settings + operating hours for a restaurant.
 * When the columns are null (never set), returns null so the UI can
 * render sensible defaults.
 */
export async function getRestaurantSettings(
  restaurantId: string,
): Promise<RestaurantSettingsView> {
  const restaurant = await restaurantRepository.findRestaurantById(
    restaurantId,
  );
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }
  return {
    settings:
      restaurant.settings && typeof restaurant.settings === "object"
        ? (restaurant.settings as Record<string, unknown>)
        : null,
    // Normalized on read (Phase 18): legacy {open,close} blobs present
    // as the weekly shape; stored data is never mutated by reads.
    operatingHours: normalizeOperatingHours(restaurant.operatingHours),
  };
}

/**
 * Update the settings / operatingHours JSON columns. The input is the
 * validated, normalised object from `validateRestaurantSettings`.
 *
 * When `settings` is provided, it **replaces** the whole JSON blob
 * (a merge would be surprising behaviour for an admin editing a
 * form). When only `operatingHours` is provided, the settings column
 * is left untouched.
 */
export async function updateRestaurantSettings(
  restaurantId: string,
  settings: RestaurantSettingsInput,
  operatingHours?: OperatingHoursInput | null,
): Promise<RestaurantSettingsView> {
  const restaurant = await restaurantRepository.findRestaurantById(
    restaurantId,
  );
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  await restaurantRepository.updateRestaurantSettings(
    restaurantId,
    settings,
    operatingHours,
  );

  return getRestaurantSettings(restaurantId);
}
