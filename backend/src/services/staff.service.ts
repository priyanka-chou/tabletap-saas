import type { Staff } from "../generated/prisma/client.js";
import { staffRepository } from "../repositories/staff.repository.js";
import { AppError } from "../error/AppError.js";
import type {
  CreateStaffInput,
  UpdateStaffInput,
  StaffStatus,
} from "../validations/staff.validation.js";

/**
 * Staff service — business rules for the Staff module.
 *
 * - All operations are scoped to a single restaurant.
 * - Email uniqueness per restaurant is enforced by the DB (P2002 → 409).
 */

export async function getStaff(restaurantId: string): Promise<Staff[]> {
  return staffRepository.findManyByRestaurantId(restaurantId);
}

/**
 * Add a staff member to a restaurant.
 *
 * @throws AppError (409) when an email already exists for this restaurant
 *   (via the DB unique constraint, mapped by the global error middleware).
 */
export async function createStaff(
  restaurantId: string,
  data: CreateStaffInput,
): Promise<Staff> {
  return staffRepository.create(restaurantId, data);
}

/**
 * Update a staff member's fields.
 *
 * @throws AppError (404) when the staff member does not exist or belongs
 *   to a different restaurant.
 */
export async function updateStaff(
  restaurantId: string,
  id: string,
  data: UpdateStaffInput,
): Promise<Staff> {
  const member = await staffRepository.findStaffByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!member) {
    throw new AppError("Staff member not found", 404);
  }
  return staffRepository.update(restaurantId, id, data);
}

/** Fast-path toggle for the inline Active/Inactive button on the Staff page. */
export async function toggleStaffStatus(
  restaurantId: string,
  id: string,
  status: StaffStatus,
): Promise<Staff> {
  const member = await staffRepository.findStaffByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!member) {
    throw new AppError("Staff member not found", 404);
  }
  return staffRepository.update(restaurantId, id, { status });
}

/**
 * Remove a staff member.
 *
 * @throws AppError (404) when the staff member does not exist or belongs
 *   to a different restaurant.
 */
export async function deleteStaff(
  restaurantId: string,
  id: string,
): Promise<{ id: string; deleted: boolean }> {
  const member = await staffRepository.findStaffByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!member) {
    throw new AppError("Staff member not found", 404);
  }
  await staffRepository.delete(restaurantId, id);
  return { id, deleted: true };
}
