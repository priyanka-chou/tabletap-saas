
import {
  notificationRepository,
  type CreateNotificationData,
} from "../repositories/notification.repository.js";
import { emitOrderEvent } from "../socket.js";

export async function createNotification(
  data: CreateNotificationData,
) {
  // 1. Save notification in database first.
  const notification = await notificationRepository.create(data);

  // 2. Emit only after successful database save.
  emitOrderEvent(data.restaurantId, "notification:new", notification);

  return notification;
}

export async function getNotifications(
  restaurantId: string,
  page = 1,
  pageSize = 20,
) {
  return notificationRepository.findMany(restaurantId, {
    page,
    pageSize,
  });
}

export async function getUnreadNotificationCount(
  restaurantId: string,
) {
  return notificationRepository.countUnread(restaurantId);
}

export async function markNotificationAsRead(
  restaurantId: string,
  id: string,
) {
  return notificationRepository.markAsRead(restaurantId, id);
}

export async function markAllNotificationsAsRead(
  restaurantId: string,
) {
  return notificationRepository.markAllAsRead(restaurantId);
}

