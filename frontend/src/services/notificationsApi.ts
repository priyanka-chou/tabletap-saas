
import api from "./api";

export type NotificationType = "ORDER_NEW" | "ORDER_STATUS";

export interface AppNotification {
  id: string;
  restaurantId: string;
  orderId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  /** Derived from the linked order's table; null when there is no table. */
  tableNumber: number | null;
  isRead: boolean;
  createdAt: string;
}

interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
}

interface NotificationsListData {
  notifications: AppNotification[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export async function getNotifications(
  page = 1,
  pageSize = 20,
): Promise<NotificationsListData> {
  const response = await api.get<ApiResponse<NotificationsListData>>(
    "/notifications",
    { params: { page, pageSize } },
  );

  return response.data.data;
}

export async function getUnreadNotificationCount(): Promise<number> {
  const response = await api.get<ApiResponse<{ count: number }>>(
    "/notifications/unread-count",
  );

  return response.data.data.count;
}

export async function markNotificationAsRead(
  id: string,
): Promise<AppNotification> {
  const response = await api.patch<ApiResponse<AppNotification>>(
    `/notifications/${id}/read`,
  );

  return response.data.data;
}

export async function markAllNotificationsAsRead(): Promise<number> {
  const response = await api.patch<ApiResponse<{ updatedCount: number }>>(
    "/notifications/read-all",
  );

  return response.data.data.updatedCount;
}
