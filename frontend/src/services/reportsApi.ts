import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export type ReportRange = "Today" | "7 Days" | "30 Days" | "Custom";

export interface ReportsSummary {
  revenue: number;
  orders: number;
  avgOrderValue: number;
}

export interface ReportsTopItem {
  name: string;
  quantity: number;
  revenue: number;
}

export interface ReportsItemSale {
  name: string;
  quantity: number;
  revenue: number;
}

export interface ReportsDailySales {
  date: string; // YYYY-MM-DD
  revenue: number;
  orders: number;
}

export interface ReportsWeeklySales {
  weekStart: string; // YYYY-MM-DD (Monday)
  revenue: number;
  orders: number;
}

export interface ReportsMonthlySales {
  month: string; // YYYY-MM
  revenue: number;
  orders: number;
}

export interface ReportsSales {
  daily: ReportsDailySales[];
  weekly: ReportsWeeklySales[];
  monthly: ReportsMonthlySales[];
}

export interface ReportsTableUsage {
  tableId: string | null;
  tableNumber: number | null;
  orderCount: number;
  share: number; // 0..100
}

export interface ReportsData {
  range: { from: string; to: string };
  summary: ReportsSummary;
  sales: ReportsSales;
  topItems: ReportsTopItem[];
  items: ReportsItemSale[];
  tableUsage: ReportsTableUsage[];
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toReportsApiError(err: unknown): {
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

/**
 * Fetch reports for a date range.
 *
 * @param range preset range ("Today" | "7 Days" | "30 Days"), or omit and
 *   pass `from`/`to` ISO date strings for a custom range.
 */
export const getReports = async (
  range?: ReportRange,
  from?: string,
  to?: string,
): Promise<ReportsData> => {
  const params: Record<string, string> = {};
  if (range) params.range = range;
  if (from) params.from = from;
  if (to) params.to = to;
  const response = await api.get<SuccessEnvelope<ReportsData>>("/reports", {
    params,
  });
  return response.data.data;
};
