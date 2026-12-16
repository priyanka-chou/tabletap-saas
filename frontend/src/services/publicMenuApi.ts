import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export interface PublicMenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  category: string;
  /** Authoritative category id (Phase 19); null on legacy rows. */
  categoryId: string | null;
}

export interface PublicDayHours {
  open: string | null;
  close: string | null;
  closed: boolean;
}

export interface PublicRestaurantInfo {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  phone: string | null;
  /** Free-text description (Phase 20); null when not set. */
  description: string | null;
  logoUrl: string | null;
  settings: Record<string, unknown> | null;
  /** Normalized weekly schedule (Phase 18); null = always open. */
  operatingHours: {
    timezone: string;
    weekly: Record<string, PublicDayHours>;
  } | null;
  /** Server-evaluated open state at fetch time (UX hint; API enforces). */
  isOpenNow?: boolean;
  todayHours?: PublicDayHours | null;
  nextOpeningTime?: string | null;
  closesAt?: string | null;
}

export interface PublicMenuResponse {
  restaurant: PublicRestaurantInfo;
  /** Active categories in configured order (Phase 19). */
  categories: { id: string; name: string; sortOrder: number }[];
  items: PublicMenuItem[];
}

/** Menu fetched via a table's QR token; also carries the resolved table #. */
export interface PublicMenuByQrResponse extends PublicMenuResponse {
  tableNumber: number | null;
}

export interface PublicOrderInput {
  items: Array<{
    menuItemId: string;
    quantity: number;
  }>;
  discount?: number;
  /**
   * Client-minted idempotency token (32 hex chars, e.g. from
   * crypto.getRandomValues). When the same order is retried after a
   * perceived failure (or the "Place Order" button is tapped twice), the
   * backend returns the already-created order instead of duplicating it.
   *
   * Generate one token per logical order (mint before the first attempt,
   * reuse it on every retry) — not per tap.
   */
  orderKey?: string;
}

/** One line in the public-safe order/tracking DTO. */
export interface PublicOrderLineItem {
  /** Order-line id — the customer uses it to cancel this specific item. */
  id: string;
  name: string;
  quantity: number;
  price: number;
  /** Line cancellation state: "Active" | "Cancelled". */
  status: string;
}

/**
 * Public-safe order state returned by the tracking endpoint.
 *
 * The backend deliberately omits internal identifiers (order id, tableId,
 * restaurantId), the idempotency key, payment internals, and the token hash.
 */
export interface PublicOrderDetails {
  number: number;
  status: string;
  tableNumber: number | null;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  /** ISO-8601 timestamp from the backend. */
  placedAt: string;
  items: PublicOrderLineItem[];
}

/**
 * Successful public order creation. `trackingToken` is returned exactly once
 * and is the bearer capability for the login-free tracking page.
 */
export interface PublicCreatedOrder extends PublicOrderDetails {
  trackingToken: string;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toPublicMenuApiError(err: unknown): {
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
 * Fetch the public menu + restaurant info for a given slug. No auth.
 * Used by the customer-facing /customer/menu surface.
 */
export const getPublicMenu = async (
  slug: string,
): Promise<PublicMenuResponse> => {
  const response = await api.get<SuccessEnvelope<PublicMenuResponse>>(
    `/public/menu/${encodeURIComponent(slug)}`,
  );
  return response.data.data;
};

/**
 * Fetch the menu + table for a scanned table QR token. The backend resolves
 * the owning restaurant and table from the token, so the customer UI is tied
 * to exactly the table that was scanned.
 */
export const getPublicMenuByQrToken = async (
  qrToken: string,
): Promise<PublicMenuByQrResponse> => {
  const response = await api.get<SuccessEnvelope<PublicMenuByQrResponse>>(
    `/public/qr/${encodeURIComponent(qrToken)}/menu`,
  );
  return response.data.data;
};

/**
 * Place an order for the table whose QR token was scanned. The backend uses
 * the token to resolve the restaurant + table, so a customer cannot point
 * the order at a different restaurant by editing the request.
 */
export const createPublicOrderByQrToken = async (
  qrToken: string,
  payload: PublicOrderInput,
): Promise<PublicCreatedOrder> => {
  const response = await api.post<SuccessEnvelope<PublicCreatedOrder>>(
    `/public/qr/${encodeURIComponent(qrToken)}/orders`,
    payload,
  );
  return response.data.data;
};
