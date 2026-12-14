import { prisma } from "../config/prisma.js";
import type { Order, Prisma } from "../generated/prisma/client.js";

/**
 * An order row with its table relation joined (id + human-readable number).
 * Detail/status call sites use this so they can surface the real table
 * number without a second query.
 */
export type OrderWithTable = Order & {
  table: { id: string; number: number } | null;
};

/**
 * Order repository — database operations for the Order and OrderItem models.
 *
 * All queries are scoped by restaurantId. Order creation is a single
 * transaction that inserts the order row and its items together so the two
 * are always consistent.
 */

export interface CreateOrderData {
  tableId?: string | null;
  status: string;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paymentMethod?: string;
  paymentStatus?: string;
  notes?: string;
  items: CreateOrderItem[];
  /**
   * Random, high-entropy client-minted idempotency token (32 hex chars).
   * Required on every create: a second request carrying the same key
   * resolves to the already-created order instead of duplicating it.
   * Uniqueness is enforced by the DB, so concurrent identical requests
   * (e.g. a double-tap that lands while the first insert is still
   * committing) are safe — only one wins, the other surfaces as P2002.
   */
  orderKey: string;
}

/** A single order-item line as supplied at create time (no id/orderId). */
export interface CreateOrderItem {
  menuItemId?: string | null;
  name: string;
  quantity: number;
  price: number;
}

export interface OrderItem {
  menuItemId?: string | null;
  name: string;
  quantity: number;
  price: number;
}

export interface OrderListOptions {
  status?: string;
  limit?: number;
  /** 1-based page number (used when page & pageSize are both provided). */
  page?: number;
  /** Page size (used when page & pageSize are both provided). */
  pageSize?: number;
  /** Filter to orders placed on or after this instant (inclusive). */
  from?: Date;
  /** Filter to orders placed on or before this instant (inclusive). */
  to?: Date;
}

export interface PaginatedOrders {
  orders: Order[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface OrderRepository {
  findManyByRestaurantId(
    restaurantId: string,
    options?: OrderListOptions,
  ): Promise<Order[]>;
  /**
   * Find a single page of orders for a restaurant. Returns the page plus
   * total count so the caller can compute totalPages.
   */
  findPageByRestaurantId(
    restaurantId: string,
    options: OrderListOptions & { page: number; pageSize: number },
  ): Promise<PaginatedOrders>;
  findOrderWithItems(
    restaurantId: string,
    id: string,
  ): Promise<OrderWithTable | null>;
  create(
    restaurantId: string,
    data: CreateOrderData,
  ): Promise<Order>;
  update(
    restaurantId: string,
    id: string,
    data: Prisma.OrderUpdateInput,
  ): Promise<Order>;
}

export class OrderRepositoryImpl implements OrderRepository {
  /** Build the shared `where` clause from the options (status + date range). */
  private buildWhere(
    restaurantId: string,
    options?: OrderListOptions,
  ): Prisma.OrderWhereInput {
    return {
      restaurantId,
      ...(options?.status ? { status: options.status } : {}),
      ...(options?.from || options?.to
        ? {
            placedAt: {
              ...(options?.from ? { gte: options.from } : {}),
              ...(options?.to ? { lte: options.to } : {}),
            },
          }
        : {}),
    };
  }

  async findManyByRestaurantId(
    restaurantId: string,
    options?: OrderListOptions,
  ): Promise<Order[]> {
    return prisma.order.findMany({
      where: this.buildWhere(restaurantId, options),
      include: { items: true, table: { select: { id: true, number: true } } },
      // id tiebreaker: orders sharing a placedAt instant must order
      // deterministically, or paginated slices can skip/duplicate rows.
      orderBy: [{ placedAt: "desc" }, { id: "desc" }],
      take: options?.limit,
    });
  }

  async findPageByRestaurantId(
    restaurantId: string,
    options: OrderListOptions & { page: number; pageSize: number },
  ): Promise<PaginatedOrders> {
    const where = this.buildWhere(restaurantId, options);
    const page = options.page;
    const pageSize = options.pageSize;
    const total = await prisma.order.count({ where });
    const orders = await prisma.order.findMany({
      where,
      include: { items: true, table: { select: { id: true, number: true } } },
      // id tiebreaker keeps page boundaries stable when placedAt ties.
      orderBy: [{ placedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return {
      orders,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async findOrderWithItems(
    restaurantId: string,
    id: string,
  ): Promise<OrderWithTable | null> {
    return prisma.order.findFirst({
      where: { id, restaurantId },
      include: { items: true, table: { select: { id: true, number: true } } },
    });
  }

  /**
   * Create an order and its items in a single transaction.
   *
   * The human-readable number is allocated INSIDE the transaction under a
   * per-restaurant advisory lock: concurrent creators serialize on the
   * lock, then each computes max+1 against the latest committed rows, so
   * numbers stay unique per restaurant (different restaurants may reuse
   * the same number) without a schema-level unique constraint.
   */
  async create(restaurantId: string, data: CreateOrderData): Promise<Order> {
    // Idempotent create: when a request carrying an already-used orderKey
    // arrives (a retry / double-tap after a perceived failure), return the
    // existing row instead of inserting a duplicate. The lookup is scoped
    // to this restaurant so a key from another tenant can never resolve to
    // (and leak) that tenant's order. A fresh unique key inserts normally;
    // a concurrent insert of the same key surfaces as P2002 (handled by the
    // global error middleware → 409), so the client can always retry.
    const existing = await prisma.order.findFirst({
      where: { orderKey: data.orderKey, restaurantId },
      include: { items: true },
    });
    if (existing) return existing;

    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${restaurantId}))`;
      const max = await tx.order.aggregate({
        where: { restaurantId },
        _max: { number: true },
      });
      const order = await tx.order.create({
        data: {
          restaurantId,
          tableId: data.tableId ?? null,
          number: (max._max.number ?? 0) + 1,
          status: data.status,
          subtotal: data.subtotal,
          tax: data.tax,
          discount: data.discount,
          total: data.total,
          paymentMethod: data.paymentMethod ?? null,
          paymentStatus: data.paymentStatus ?? null,
          notes: data.notes ?? null,
          orderKey: data.orderKey,
        },
      });

      if (data.items.length > 0) {
        await tx.orderItem.createMany({
          data: data.items.map((item) => ({
            orderId: order.id,
            menuItemId: item.menuItemId ?? null,
            name: item.name,
            quantity: item.quantity,
            price: item.price,
          })),
        });
      }

      // Flip the table to Occupied inside the SAME transaction: order,
      // items, and table state commit or roll back together, so a failed
      // create cannot leave the table flipped and a committed order can
      // never sit on a table still showing Available.
      if (data.tableId) {
        await tx.table.updateMany({
          where: { id: data.tableId, restaurantId },
          data: { status: "Occupied" },
        });
      }

      return order;
    });
  }

  async update(
    restaurantId: string,
    id: string,
    data: Prisma.OrderUpdateInput,
  ): Promise<Order> {
    await this.assertOrderBelongsToRestaurant(restaurantId, id);
    // Apply the update, then re-fetch the row with items + table included so
    // callers (especially the kitchen KDS, which renders order.items and
    // order.table) receive a complete order. A bare `order.update` would
    // omit those relations, leaving `items`/`table` undefined on the client
    // and crashing the render (blank screen).
    const updated = await prisma.order.update({
      where: { id },
      data,
    });
    return prisma.order.findFirstOrThrow({
      where: { id: updated.id },
      include: { items: true, table: { select: { id: true, number: true } } },
    });
  }

  private async assertOrderBelongsToRestaurant(
    restaurantId: string,
    id: string,
  ): Promise<void> {
    const found = await prisma.order.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!found) {
      const error = new Error("Record to update does not exist.");
      (error as { code?: string }).code = "P2025";
      throw error;
    }
  }
}

export const orderRepository: OrderRepository = new OrderRepositoryImpl();
