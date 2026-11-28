import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export interface RestaurantSettings {
  currency?: string;
  taxRate?: number; // 0..1
  allowPreOrder?: boolean;
  requireTip?: boolean;
  [key: string]: unknown;
}

export interface OperatingHours {
  open: string | null;
  close: string | null;
}

export interface SettingsView {
  settings: RestaurantSettings | null;
  operatingHours: OperatingHours | null;
}

export interface UpdateSettingsInput {
  settings: RestaurantSettings;
  operatingHours?: OperatingHours;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toSettingsApiError(err: unknown): {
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

export const getSettings = async (): Promise<SettingsView> => {
  const response = await api.get<SuccessEnvelope<SettingsView>>(
    "/restaurants/me/settings",
  );
  return response.data.data;
};

export const updateSettings = async (
  payload: UpdateSettingsInput,
): Promise<SettingsView> => {
  const response = await api.put<SuccessEnvelope<SettingsView>>(
    "/restaurants/me/settings",
    payload,
  );
  return response.data.data;
};
