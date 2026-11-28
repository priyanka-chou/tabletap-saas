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

export interface PublicOrderInput {
  tableNumber: number;
  items: Array<{
    menuItemId: string;
    quantity: number;
  }>;
  taxRate?: number;
  discount?: number;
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
 * Place a public (unauthenticated) order on a specific table at a
 * restaurant. "Pay at table" — no payment step.
 */
export const createPublicOrder = async (
  slug: string,
  payload: PublicOrderInput,
): Promise<unknown> => {
  const response = await api.post<SuccessEnvelope<unknown>>(
    `/public/menu/${encodeURIComponent(slug)}/orders`,
    payload,
  );
  return response.data.data;
};
