import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export interface Restaurant {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  description: string | null;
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
  description?: string | null;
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

/**
 * POST /restaurants/me/logo (multipart, OWNER only).
 *
 * Sends the selected file as a "logo" form part; axios/browser sets the
 * multipart boundary automatically (do not force a Content-Type).
 */
export const uploadRestaurantLogo = async (
  file: File,
): Promise<Restaurant> => {
  const formData = new FormData();
  formData.append("logo", file);
  const response = await api.post<SuccessEnvelope<Restaurant>>(
    "/restaurants/me/logo",
    formData,
  );
  return response.data.data;
};

/**
 * DELETE /restaurants/me/logo (OWNER only).
 * Removes the stored logo (DB field + owned file).
 */
export const removeRestaurantLogo = async (): Promise<Restaurant> => {
  const response = await api.delete<SuccessEnvelope<Restaurant>>(
    "/restaurants/me/logo",
  );
  return response.data.data;
};
