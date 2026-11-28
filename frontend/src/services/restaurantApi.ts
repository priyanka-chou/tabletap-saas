import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export interface Restaurant {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  phone: string | null;
  address: string | null;
  logoUrl: string | null;
  settings: Record<string, unknown> | null;
  operatingHours: { open: string | null; close: string | null } | null;
}

export interface UpdateRestaurantInput {
  name?: string;
  phone?: string | null;
  address?: string | null;
  logoUrl?: string | null;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toRestaurantApiError(err: unknown): {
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

export const getRestaurant = async (): Promise<Restaurant> => {
  const response = await api.get<SuccessEnvelope<Restaurant>>(
    "/restaurants/me",
  );
  return response.data.data;
};

export const updateRestaurant = async (
  payload: UpdateRestaurantInput,
): Promise<Restaurant> => {
  const response = await api.put<SuccessEnvelope<Restaurant>>(
    "/restaurants/me",
    payload,
  );
  return response.data.data;
};
