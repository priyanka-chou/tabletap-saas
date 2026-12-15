import { prisma } from "../config/prisma.js";
import type { Prisma, Staff } from "../generated/prisma/client.js";

/**
 * Staff repository — database operations for the Staff model.
 *
 * All queries are scoped by restaurantId. The unique constraint
 * [restaurantId, email] is enforced by the DB and surfaced as P2002 → 409
 * by the global error middleware.
 */

export interface CreateStaffData {
  name: string;
  email: string;
  role: string;
  status: string;
  phone?: string;
  /** Bcrypt hash (Phase 17) — set only by the service, never from clients. */
  passwordHash?: string | null;
}

export type UpdateStaffData = Prisma.StaffUpdateManyMutationInput;

export interface StaffRepository {
  findManyByRestaurantId(restaurantId: string): Promise<Staff[]>;
  findStaffByRestaurantAndId(
    restaurantId: string,
    id: string,
  ): Promise<Staff | null>;
  /** Global lookup by primary key — used by auth (principal resolution). */
  findStaffById(id: string): Promise<Staff | null>;
  /** Scoped lookup for staff login (restaurantId + email unique pair). */
  findStaffByRestaurantAndEmail(
    restaurantId: string,
    email: string,
  ): Promise<Staff | null>;
  create(restaurantId: string, data: CreateStaffData): Promise<Staff>;
  update(
    restaurantId: string,
    id: string,
    data: UpdateStaffData,
  ): Promise<Staff>;
  delete(restaurantId: string, id: string): Promise<void>;
}

export class StaffRepositoryImpl implements StaffRepository {
  async findManyByRestaurantId(restaurantId: string): Promise<Staff[]> {
    return prisma.staff.findMany({
      where: { restaurantId },
      orderBy: { name: "asc" },
    });
  }

  async findStaffByRestaurantAndId(
    restaurantId: string,
    id: string,
  ): Promise<Staff | null> {
    return prisma.staff.findFirst({
      where: { id, restaurantId },
    });
  }

  async findStaffById(id: string): Promise<Staff | null> {
    return prisma.staff.findUnique({ where: { id } });
  }

  async findStaffByRestaurantAndEmail(
    restaurantId: string,
    email: string,
  ): Promise<Staff | null> {
    // Case-insensitive match: staff emails created before Phase 17 were
    // stored as typed; the unique constraint remains case-sensitive at
    // the DB level, this lookup only affects login resolution.
    return prisma.staff.findFirst({
      where: { restaurantId, email: { equals: email, mode: "insensitive" } },
    });
  }

  async create(restaurantId: string, data: CreateStaffData): Promise<Staff> {
    return prisma.staff.create({
      data: { ...data, restaurantId },
    });
  }

  async update(
    restaurantId: string,
    id: string,
    data: UpdateStaffData,
  ): Promise<Staff> {
    await this.assertStaffBelongsToRestaurant(restaurantId, id);
    return prisma.staff.update({
      where: { id },
      data,
    });
  }

  async delete(restaurantId: string, id: string): Promise<void> {
    await this.assertStaffBelongsToRestaurant(restaurantId, id);
    await prisma.staff.delete({
      where: { id },
    });
  }

  private async assertStaffBelongsToRestaurant(
    restaurantId: string,
    id: string,
  ): Promise<void> {
    const found = await prisma.staff.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!found) {
      const error = new Error("Record to update or delete does not exist.");
      (error as { code?: string }).code = "P2025";
      throw error;
    }
  }
}

export const staffRepository: StaffRepository = new StaffRepositoryImpl();
