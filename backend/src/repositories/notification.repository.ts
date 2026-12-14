
import { prisma } from "../config/prisma.js";
import type { Notification, Prisma } from "../generated/prisma/client.js";

export interface CreateNotificationData {
  restaurantId: string;
  orderId?: string | null;
  type: "ORDER_NEW" | "ORDER_STATUS";
  title: string;
  message: string;
}

/**
 * A stored notification enriched with the table number of its linked order.
 *
 * The table number is never copied onto the notification row: it is always
 * derived from the real `Notification.order → Order.table` relation, so a
 * renamed/moved table stays correct and historical rows need no backfill.
 * `null` when the notification has no order or the order has no table.
 */
export type NotificationWithTable = Notification & {
  tableNumber: number | null;
};

type NotificationOrderRelation = Notification & {
  order: { table: { number: number } | null } | null;
};

/** Join the minimum relation needed to resolve the table number. */
const orderTableInclude = {
  order: { select: { table: { select: { number: true } } } },
} satisfies Prisma.NotificationInclude;

function withTableNumber(
  notification: NotificationOrderRelation,
): NotificationWithTable {
  const { order, ...scalars } = notification;
  return {
    ...scalars,
    tableNumber: order?.table?.number ?? null,
  };
}

export class NotificationRepository {
  async create(data: CreateNotificationData): Promise<NotificationWithTable> {
    const notification = await prisma.notification.create({
      data,
      include: orderTableInclude,
    });

    return withTableNumber(notification);
  }

  async findMany(
    restaurantId: string,
    options: { page: number; pageSize: number },
  ): Promise<{ notifications: NotificationWithTable[]; total: number }> {
    const where: Prisma.NotificationWhereInput = { restaurantId };

    const [notifications, total] = await prisma.$transaction([
      prisma.notification.findMany({
        where,
        include: orderTableInclude,
        // id tiebreaker keeps page boundaries stable when createdAt ties.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (options.page - 1) * options.pageSize,
        take: options.pageSize,
      }),
      prisma.notification.count({ where }),
    ]);

    return { notifications: notifications.map(withTableNumber), total };
  }

  async countUnread(restaurantId: string): Promise<number> {
    return prisma.notification.count({
      where: { restaurantId, isRead: false },
    });
  }

  async markAsRead(
    restaurantId: string,
    id: string,
  ): Promise<NotificationWithTable | null> {
    const result = await prisma.notification.updateMany({
      where: { id, restaurantId, isRead: false },
      data: { isRead: true },
    });

    if (result.count === 0) {
      const existing = await prisma.notification.findFirst({
        where: { id, restaurantId },
        include: orderTableInclude,
      });
      return existing ? withTableNumber(existing) : null;
    }

    const notification = await prisma.notification.findFirst({
      where: { id, restaurantId },
      include: orderTableInclude,
    });
    return notification ? withTableNumber(notification) : null;
  }

  async markAllAsRead(restaurantId: string): Promise<number> {
    const result = await prisma.notification.updateMany({
      where: { restaurantId, isRead: false },
      data: { isRead: true },
    });

    return result.count;
  }
}

export const notificationRepository = new NotificationRepository();
