import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export type OrderStatus =
  | "New"
  | "Preparing"
  | "Ready"
  | "Served"
  | "Completed"
  | "Cancelled";

export interface OrderItem {
  id: string;
  name: string;
  quantity: number;
  price: number;
  /** Line state sent by the backend: "Active" | "Cancelled". Customer-
   *  cancelled lines are kept on the order for history and must not be
   *  presented to the kitchen as active preparation work. */
  status?: string;
}

export interface Order {
  id: string;
  number: number;
  status: OrderStatus;
  tableId: string | null;
  table: { id: string; number: number } | null;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paymentMethod: string | null;
  paymentStatus: string | null;
  notes: string | null;
  placedAt: string;
  completedAt: string | null;
  items: OrderItem[];
}

export interface CreateOrderInput {
  tableId?: string | null;
  items: Array<{
    menuItemId?: string;
    name: string;
    quantity: number;
    price: number;
  }>;
  taxRate?: number;
  discount?: number;
  paymentMethod?: string;
  notes?: string;
  /**
   * Client-minted idempotency token (32 hex chars, e.g. from
   * crypto.getRandomValues). Required by the backend on every POST /orders:
   * a repeated request carrying the same key returns the already-created
   * order instead of duplicating it (a double-tap on "Create Order" never
   * produces two rows).
   *
   * Generate one token per logical order (mint before the first attempt,
   * reuse it on every retry) — not per tap.
   */
  orderKey: string;
}

export interface GetOrdersOptions {
  status?: OrderStatus;
  limit?: number;
}

/**
 * Options for a paginated orders list. When `page` or `pageSize` is
 * supplied the response is a `{ orders, pagination }` envelope rather
 * than a bare array.
 */
export interface GetOrdersPageOptions {
  status?: OrderStatus;
  /** 1-based page number. Defaults to 1. */
  page?: number;
  /** Items per page. Defaults to 20. */
  pageSize?: number;
  /** Filter to orders placed on/after this date (YYYY-MM-DD or ISO). */
  from?: string;
  /** Filter to orders placed on/before this date (YYYY-MM-DD or ISO). */
  to?: string;
}

export interface OrdersPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PaginatedOrders {
  orders: Order[];
  pagination: OrdersPagination;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toOrdersApiError(err: unknown): {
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

export const getOrders = async (
  options?: GetOrdersOptions,
): Promise<Order[]> => {
  const params: Record<string, string> = {};
  if (options?.status) params.status = options.status;
  if (options?.limit !== undefined) params.limit = String(options.limit);
  const response = await api.get<SuccessEnvelope<Order[]>>("/orders", {
    params,
  });
  return response.data.data;
};

/**
 * Fetch a single page of orders with pagination metadata. Use this when the
 * UI shows "page 1 of N" style controls. Returns `{ orders, pagination }`.
 *
 * `from`/`to` (if provided) filter on `placedAt` and are also honored by the
 * backend.
 */
export const getOrdersPage = async (
  options: GetOrdersPageOptions = {},
): Promise<PaginatedOrders> => {
  const params: Record<string, string> = {};
  if (options.status) params.status = options.status;
  if (options.page !== undefined) params.page = String(options.page);
  if (options.pageSize !== undefined)
    params.pageSize = String(options.pageSize);
  if (options.from) params.from = options.from;
  if (options.to) params.to = options.to;
  const response = await api.get<SuccessEnvelope<PaginatedOrders>>("/orders", {
    params,
  });
  return response.data.data;
};

export const getOrder = async (id: string): Promise<Order> => {
  const response = await api.get<SuccessEnvelope<Order>>(`/orders/${id}`);
  return response.data.data;
};

export const createOrder = async (
  payload: CreateOrderInput,
): Promise<Order> => {
  const response = await api.post<SuccessEnvelope<Order>>("/orders", payload);
  return response.data.data;
};

export const updateOrderStatus = async (
  id: string,
  status: OrderStatus,
  extra?: { paymentMethod?: string; paymentStatus?: string },
): Promise<Order> => {
  const body: Record<string, string> = { status };
  if (extra?.paymentMethod) body.paymentMethod = extra.paymentMethod;
  if (extra?.paymentStatus) body.paymentStatus = extra.paymentStatus;
  const response = await api.patch<SuccessEnvelope<Order>>(
    `/orders/${id}/status`,
    body,
  );
  return response.data.data;
};
