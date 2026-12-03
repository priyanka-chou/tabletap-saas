import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export interface PublicMenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  category: string;
}

export interface PublicRestaurantInfo {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  phone: string | null;
  logoUrl: string | null;
  settings: Record<string, unknown> | null;
  operatingHours: { open: string | null; close: string | null } | null;
}

export interface PublicMenuResponse {
  restaurant: PublicRestaurantInfo;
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
): Promise<unknown> => {
  const response = await api.post<SuccessEnvelope<unknown>>(
    `/public/qr/${encodeURIComponent(qrToken)}/orders`,
    payload,
  );
  return response.data.data;
};
