import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export interface DashboardToday {
  totalOrders: number;
  completedOrders: number;
  pendingOrders: number;
  revenue: number;
}

export interface DashboardRecentOrder {
  id: string;
  number: number;
  status: string;
  total: number;
  placedAt: string;
  itemsSummary: string;
}

export interface DashboardTopItem {
  name: string;
  quantity: number;
}

export interface DashboardData {
  today: DashboardToday;
  recentOrders: DashboardRecentOrder[];
  topItems: DashboardTopItem[];
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toDashboardApiError(err: unknown): {
  status: number;
  message: string;
} {
  const axiosErr = err as {
    response?: { status?: number; data?: { message?: string } };
    message?: string;
  };
  return {
    status: axiosErr.response?.status ?? 0,
    message:
      axiosErr.response?.data?.message ??
      axiosErr.message ??
      "Something went wrong. Please try again.",
  };
}

// ── API functions ────────────────────────────────────────────────────────

export const getDashboard = async (): Promise<DashboardData> => {
  const response = await api.get<SuccessEnvelope<DashboardData>>(
    "/dashboard",
  );
  return response.data.data;
};
