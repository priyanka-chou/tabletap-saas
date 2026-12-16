import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export interface RestaurantSettings {
  currency?: string;
  taxRate?: number; // 0..1
  allowPreOrder?: boolean;
  requireTip?: boolean;
  [key: string]: unknown;
}

export type WeekdayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export interface DaySchedule {
  open: string | null;
  close: string | null;
  closed: boolean;
}

/** Canonical weekly schedule (Phase 18), normalized by the backend. */
export interface OperatingHours {
  timezone: string;
  weekly: Record<WeekdayKey, DaySchedule>;
}

export interface SettingsView {
  settings: RestaurantSettings | null;
  operatingHours: OperatingHours | null;
}

export interface UpdateSettingsInput {
  settings: RestaurantSettings;
  /** Omit to leave unchanged; null clears the schedule (always open). */
  operatingHours?: OperatingHours | null;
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
