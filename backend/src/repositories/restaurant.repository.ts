import { prisma } from "../config/prisma.js";
import type {
  Plan,
  PlanChangeRequest,
  PlanChangeRequestStatus,
  PlanKey,
  Restaurant,
  Subscription,
  SubscriptionStatus,
} from "../generated/prisma/client.js";

/**
 * Restaurant / Plan / Subscription repository — database operations only.
 *
 * This module is the single place that reads and writes Restaurant, Plan
 * and Subscription rows. It does not build slugs or compute trial days;
 * those concerns belong to the service layer above it.
 */

export interface RestaurantRepository {
  // Restaurant operations
  findRestaurantByOwnerId(ownerId: string): Promise<Restaurant | null>;
  findRestaurantById(id: string): Promise<Restaurant | null>;
  findRestaurantBySlug(slug: string): Promise<Restaurant | null>;
  createRestaurant(data: {
    ownerId: string;
    name: string;
    slug: string;
  }): Promise<Restaurant>;
  updateRestaurant(
    id: string,
    data: {
      name?: string;
      phone?: string | null;
      address?: string | null;
      description?: string | null;
      logoUrl?: string | null;
      slug?: string;
    },
  ): Promise<Restaurant>;
  updateRestaurantSettings(
    id: string,
    settings: unknown,
    operatingHours?: unknown,
  ): Promise<Restaurant>;

  // Plan operations
  findPlans(): Promise<Plan[]>;
  findPlanByKey(key: PlanKey): Promise<Plan | null>;
  findPlanById(id: string): Promise<Plan | null>;

  // Subscription operations
  findSubscriptionByRestaurantId(
    restaurantId: string,
  ): Promise<Subscription | null>;
  createSubscription(data: {
    restaurantId: string;
    planId: string;
    status: SubscriptionStatus;
    startsAt: Date;
    endsAt?: Date | null;
  }): Promise<Subscription>;
  updateSubscription(
    id: string,
    data: {
      planId?: string;
      status?: SubscriptionStatus;
      startsAt?: Date;
      endsAt?: Date | null;
    },
  ): Promise<Subscription>;

  // Plan change request operations
  createPlanChangeRequest(data: {
    restaurantId: string;
    planId: string;
    paymentReference?: string | null;
    status?: PlanChangeRequestStatus;
  }): Promise<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }>;
  findPendingPlanChangeRequestByRestaurantId(
    restaurantId: string,
  ): Promise<(PlanChangeRequest & { plan: Plan; restaurant: Restaurant }) | null>;
  findPlanChangeRequestById(
    id: string,
  ): Promise<(PlanChangeRequest & { plan: Plan; restaurant: Restaurant }) | null>;
  listPlanChangeRequests(filter?: {
    status?: PlanChangeRequestStatus;
    restaurantId?: string;
  }): Promise<Array<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }>>;
  updatePlanChangeRequest(
    id: string,
    data: {
      status?: PlanChangeRequestStatus;
      reviewedBy?: string | null;
      reviewedAt?: Date | null;
      adminNote?: string | null;
    },
  ): Promise<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }>;

  // Admin operations
  updateRestaurantStatus(
    id: string,
    status: "Active" | "Suspended",
  ): Promise<Restaurant>;
  listRestaurants(): Promise<Restaurant[]>;
  listRestaurantsAdmin(filters?: {
    search?: string;
    status?: "Active" | "Suspended";
    page?: number;
    limit?: number;
  }): Promise<{ restaurants: Restaurant[]; total: number }>;
}

export class RestaurantRepositoryImpl implements RestaurantRepository {
  // ─── Restaurant operations ───────────────────────────────────────────

  async findRestaurantByOwnerId(ownerId: string): Promise<Restaurant | null> {
    return prisma.restaurant.findUnique({
      where: { ownerId },
    });
  }

  async findRestaurantById(id: string): Promise<Restaurant | null> {
    return prisma.restaurant.findUnique({
      where: { id },
    });
  }

  async findRestaurantBySlug(slug: string): Promise<Restaurant | null> {
    return prisma.restaurant.findUnique({
      where: { slug },
    });
  }

  async createRestaurant(data: {
    ownerId: string;
    name: string;
    slug: string;
  }): Promise<Restaurant> {
    return prisma.restaurant.create({
      data,
    });
  }

  async updateRestaurant(
    id: string,
    data: {
      name?: string;
      phone?: string | null;
      address?: string | null;
      description?: string | null;
      logoUrl?: string | null;
      slug?: string;
    },
  ): Promise<Restaurant> {
    return prisma.restaurant.update({
      where: { id },
      data,
    });
  }

  /**
   * Update the settings / operatingHours JSON columns on the restaurant
   * row. Both arguments are optional; only the fields the caller provides
   * are written, all others keep their current value.
   */
  async updateRestaurantSettings(
    id: string,
    settings: unknown,
    operatingHours?: unknown,
  ): Promise<Restaurant> {
    const data: Record<string, unknown> = {};
    if (settings !== undefined) data.settings = settings;
    if (operatingHours !== undefined) data.operatingHours = operatingHours;
    return prisma.restaurant.update({
      where: { id },
      data,
    });
  }

  /**
   * Update the restaurant's lifecycle status ("Active" / "Suspended").
   * Used exclusively by the super-admin panel; the owner flow never
   * mutates its own status.
   */
  async updateRestaurantStatus(
    id: string,
    status: "Active" | "Suspended",
  ): Promise<Restaurant> {
    return prisma.restaurant.update({
      where: { id },
      data: { status },
    });
  }

  // ─── Admin reads ───────────────────────────────────────────────────────
  //
  // These queries are used by the super-admin panel and intentionally skip
  // the per-restaurant scoping the rest of this repository applies.

  /** List every restaurant for the admin panel, newest first. */
  async listRestaurants(): Promise<Restaurant[]> {
    return prisma.restaurant.findMany({
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * List restaurants for the super-admin panel with optional search,
   * status filter, and pagination. All filtering is pushed down to the DB
   * via Prisma (no in-memory filtering).
   *
   * - search: matches restaurant name or slug (case-insensitive, substring).
   * - status: "Active" or "Suspended".
   * - page / limit: paginated slice with safe defaults.
   * - ordering: createdAt descending, with id descending as a stable
   *   tiebreaker so pagination is deterministic.
   */
  async listRestaurantsAdmin(filters?: {
    search?: string;
    status?: "Active" | "Suspended";
    page?: number;
    limit?: number;
  }): Promise<{ restaurants: Restaurant[]; total: number }> {
    const page = filters?.page ?? 1;
    const limit = Math.min(filters?.limit ?? 20, 100);
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = {};
    if (filters?.status) where.status = filters.status;
    if (filters?.search) {
      where.OR = [
        { name: { contains: filters.search, mode: "insensitive" } },
        { slug: { contains: filters.search, mode: "insensitive" } },
        { owner: { name: { contains: filters.search, mode: "insensitive" } } },
        { owner: { email: { contains: filters.search, mode: "insensitive" } } },
      ];
    }

    const [restaurants, total] = await Promise.all([
      prisma.restaurant.findMany({
        where,
        skip,
        take: limit,
        // Deterministic pagination: `id` breaks createdAt ties so rows
        // cannot shift between pages when timestamps collide.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      prisma.restaurant.count({ where }),
    ]);

    return { restaurants, total };
  }

  // ─── Plan operations ─────────────────────────────────────────────────

  async findPlans(): Promise<Plan[]> {
    return prisma.plan.findMany({
      orderBy: { priceInr: "asc" },
    });
  }

  async findPlanByKey(key: PlanKey): Promise<Plan | null> {
    return prisma.plan.findUnique({
      where: { key },
    });
  }

  async findPlanById(id: string): Promise<Plan | null> {
    return prisma.plan.findUnique({
      where: { id },
    });
  }

  // ─── Subscription operations ─────────────────────────────────────────

  async findSubscriptionByRestaurantId(
    restaurantId: string,
  ): Promise<Subscription | null> {
    return prisma.subscription.findUnique({
      where: { restaurantId },
    });
  }

  async createSubscription(data: {
    restaurantId: string;
    planId: string;
    status: SubscriptionStatus;
    startsAt: Date;
    endsAt?: Date | null;
  }): Promise<Subscription> {
    return prisma.subscription.create({
      data,
    });
  }

  async updateSubscription(
    id: string,
    data: {
      planId?: string;
      status?: SubscriptionStatus;
      startsAt?: Date;
      endsAt?: Date | null;
    },
  ): Promise<Subscription> {
    return prisma.subscription.update({
      where: { id },
      data,
    });
  }

  // ─── Plan change request operations ───────────────────────────────────

  async createPlanChangeRequest(data: {
    restaurantId: string;
    planId: string;
    paymentReference?: string | null;
    status?: PlanChangeRequestStatus;
  }): Promise<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }> {
    return prisma.planChangeRequest.create({
      data,
      include: { plan: true, restaurant: true },
    });
  }

  async findPendingPlanChangeRequestByRestaurantId(
    restaurantId: string,
  ): Promise<(PlanChangeRequest & { plan: Plan; restaurant: Restaurant }) | null> {
    return prisma.planChangeRequest.findFirst({
      where: { restaurantId, status: "PENDING" },
      include: { plan: true, restaurant: true },
    });
  }

  async findPlanChangeRequestById(
    id: string,
  ): Promise<(PlanChangeRequest & { plan: Plan; restaurant: Restaurant }) | null> {
    return prisma.planChangeRequest.findUnique({
      where: { id },
      include: { plan: true, restaurant: true },
    });
  }

  async listPlanChangeRequests(filter?: {
    status?: PlanChangeRequestStatus;
    restaurantId?: string;
  }): Promise<Array<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }>> {
    return prisma.planChangeRequest.findMany({
      where: {
        ...(filter?.status ? { status: filter.status } : {}),
        ...(filter?.restaurantId ? { restaurantId: filter.restaurantId } : {}),
      },
      include: { plan: true, restaurant: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async updatePlanChangeRequest(
    id: string,
    data: {
      status?: PlanChangeRequestStatus;
      reviewedBy?: string | null;
      reviewedAt?: Date | null;
      adminNote?: string | null;
    },
  ): Promise<PlanChangeRequest & { plan: Plan; restaurant: Restaurant }> {
    return prisma.planChangeRequest.update({
      where: { id },
      data,
      include: { plan: true, restaurant: true },
    });
  }
}

export const restaurantRepository: RestaurantRepository =
  new RestaurantRepositoryImpl();
