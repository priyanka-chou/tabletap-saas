import { prisma } from "../config/prisma.js";
import type { Order, Prisma } from "../generated/prisma/client.js";

/**
 * Order repository — database operations for the Order and OrderItem models.
 *
 * All queries are scoped by restaurantId. Order creation is a single
 * transaction that inserts the order row and its items together so the two
 * are always consistent.
 */

export interface CreateOrderData {
  tableId?: string | null;
  number: number;
  status: string;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paymentMethod?: string;
  paymentStatus?: string;
  notes?: string;
  items: CreateOrderItem[];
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

export interface OrderRepository {
  findManyByRestaurantId(
    restaurantId: string,
    options?: { status?: string; limit?: number },
  ): Promise<Order[]>;
  findOrderWithItems(
    restaurantId: string,
    id: string,
  ): Promise<Order | null>;
  create(
    restaurantId: string,
    data: CreateOrderData,
  ): Promise<Order>;
  update(
    restaurantId: string,
    id: string,
    data: Prisma.OrderUpdateInput,
  ): Promise<Order>;
  nextOrderNumber(restaurantId: string): Promise<number>;
}

export class OrderRepositoryImpl implements OrderRepository {
  async findManyByRestaurantId(
    restaurantId: string,
    options?: { status?: string; limit?: number },
  ): Promise<Order[]> {
    return prisma.order.findMany({
      where: {
        restaurantId,
        ...(options?.status ? { status: options.status } : {}),
      },
      include: { items: true },
      orderBy: { placedAt: "desc" },
      take: options?.limit,
    });
  }

  async findOrderWithItems(
    restaurantId: string,
    id: string,
  ): Promise<Order | null> {
    return prisma.order.findFirst({
      where: { id, restaurantId },
      include: { items: true, table: { select: { id: true, number: true } } },
    });
  }

  /**
   * Create an order and its items in a single transaction.
   *
   * The number is computed by the service layer (it reads the current max
   * number and increments), so the repository only persists.
   */
  async create(restaurantId: string, data: CreateOrderData): Promise<Order> {
    return prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          restaurantId,
          tableId: data.tableId ?? null,
          number: data.number,
          status: data.status,
          subtotal: data.subtotal,
          tax: data.tax,
          discount: data.discount,
          total: data.total,
          paymentMethod: data.paymentMethod ?? null,
          paymentStatus: data.paymentStatus ?? null,
          notes: data.notes ?? null,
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

  /**
   * Return the next order number for a restaurant: (max number + 1), or
   * 1 when no orders exist yet.
   */
  async nextOrderNumber(restaurantId: string): Promise<number> {
    const result = await prisma.order.aggregate({
      where: { restaurantId },
      _max: { number: true },
    });
    return (result._max.number ?? 0) + 1;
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
