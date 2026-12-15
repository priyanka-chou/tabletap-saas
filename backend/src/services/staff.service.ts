import bcrypt from "bcrypt";

import type { Staff } from "../generated/prisma/client.js";
import { staffRepository } from "../repositories/staff.repository.js";
import { AppError } from "../error/AppError.js";
import { disconnectUserSockets } from "../socket.js";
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
 * - Credentials (Phase 17): passwords are bcrypt-hashed here and the
 *   hash NEVER leaves the service (`StaffPublic` strips it). Deactivation
 *   and password resets bump `tokenVersion` and sever live sockets, so
 *   revoked staff sessions die immediately on REST and Socket.IO.
 */

export type StaffPublic = Omit<Staff, "passwordHash">;

function toPublicStaff(staff: Staff): StaffPublic {
  const { passwordHash: _omit, ...rest } = staff;
  return rest;
}

export async function getStaff(restaurantId: string): Promise<StaffPublic[]> {
  const rows = await staffRepository.findManyByRestaurantId(restaurantId);
  return rows.map(toPublicStaff);
}

/**
 * Add a staff member to a restaurant. An optional initial password may be
 * supplied (owner-set at creation); it is hashed and never returned.
 *
 * @throws AppError (409) when an email already exists for this restaurant
 *   (via the DB unique constraint, mapped by the global error middleware).
 */
export async function createStaff(
  restaurantId: string,
  data: CreateStaffInput,
): Promise<StaffPublic> {
  const passwordHash = data.password
    ? await bcrypt.hash(data.password, 10)
    : null;
  const created = await staffRepository.create(restaurantId, {
    name: data.name,
    email: data.email.trim().toLowerCase(),
    role: data.role,
    status: data.status,
    phone: data.phone,
    passwordHash,
  });
  return toPublicStaff(created);
}

/**
 * Update a staff member's fields. Deactivation (status → Inactive) also
 * revokes sessions: tokenVersion is bumped and live sockets severed.
 *
 * @throws AppError (404) when the staff member does not exist or belongs
 *   to a different restaurant.
 */
export async function updateStaff(
  restaurantId: string,
  id: string,
  data: UpdateStaffInput,
): Promise<StaffPublic> {
  const member = await staffRepository.findStaffByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!member) {
    throw new AppError("Staff member not found", 404);
  }
  const deactivating = data.status === "Inactive" && member.status !== "Inactive";
  const updated = await staffRepository.update(restaurantId, id, {
    ...data,
    ...(data.email ? { email: data.email.trim().toLowerCase() } : {}),
    ...(deactivating ? { tokenVersion: { increment: 1 } } : {}),
  });
  if (deactivating) {
    disconnectUserSockets(id);
  }
  return toPublicStaff(updated);
}

/** Fast-path toggle for the inline Active/Inactive button on the Staff page. */
export async function toggleStaffStatus(
  restaurantId: string,
  id: string,
  status: StaffStatus,
): Promise<StaffPublic> {
  const member = await staffRepository.findStaffByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!member) {
    throw new AppError("Staff member not found", 404);
  }
  const deactivating = status === "Inactive" && member.status !== "Inactive";
  const updated = await staffRepository.update(restaurantId, id, {
    status,
    ...(deactivating ? { tokenVersion: { increment: 1 } } : {}),
  });
  if (deactivating) {
    disconnectUserSockets(id);
  }
  return toPublicStaff(updated);
}

/**
 * Set or reset a staff member's password (owner-initiated, Phase 17).
 * Bumps tokenVersion in the same update so every previously issued staff
 * token is revoked, and severs live sockets. The new password is bcrypt
 * hashed (cost 10, project convention) and never returned.
 *
 * @throws AppError (404) when the staff member does not exist or belongs
 *   to a different restaurant.
 */
export async function setStaffPassword(
  restaurantId: string,
  id: string,
  password: string,
): Promise<StaffPublic> {
  const member = await staffRepository.findStaffByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!member) {
    throw new AppError("Staff member not found", 404);
  }
  const passwordHash = await bcrypt.hash(password, 10);
  const updated = await staffRepository.update(restaurantId, id, {
    passwordHash,
    tokenVersion: { increment: 1 },
  });
  disconnectUserSockets(id);
  return toPublicStaff(updated);
}

/**
 * Remove a staff member. Live sockets are severed first; the deleted
 * row's tokens then fail authentication (unknown principal → 401).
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
  disconnectUserSockets(id);
  await staffRepository.delete(restaurantId, id);
  return { id, deleted: true };
}
