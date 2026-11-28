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
}

export interface GetOrdersOptions {
  status?: OrderStatus;
  limit?: number;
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
