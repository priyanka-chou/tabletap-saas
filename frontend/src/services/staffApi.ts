import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export type StaffRole = "Manager" | "Waiter" | "Kitchen Staff" | "Cashier";
export type StaffStatus = "Active" | "Inactive";

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: StaffRole;
  status: StaffStatus;
}

export interface CreateStaffInput {
  name: string;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  phone?: string;
}

export interface UpdateStaffInput {
  name?: string;
  email?: string;
  role?: StaffRole;
  status?: StaffStatus;
  phone?: string;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toStaffApiError(err: unknown): {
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

export const getStaff = async (): Promise<StaffMember[]> => {
  const response = await api.get<SuccessEnvelope<StaffMember[]>>("/staff");
  return response.data.data;
};

export const createStaff = async (
  payload: CreateStaffInput,
): Promise<StaffMember> => {
  const response = await api.post<SuccessEnvelope<StaffMember>>(
    "/staff",
    payload,
  );
  return response.data.data;
};

export const updateStaff = async (
  id: string,
  payload: UpdateStaffInput,
): Promise<StaffMember> => {
  const response = await api.patch<SuccessEnvelope<StaffMember>>(
    `/staff/${id}`,
    payload,
  );
  return response.data.data;
};

export const toggleStaffStatus = async (
  id: string,
  status: StaffStatus,
): Promise<StaffMember> => {
  const response = await api.patch<SuccessEnvelope<StaffMember>>(
    `/staff/${id}/status`,
    { status },
  );
  return response.data.data;
};

export const deleteStaff = async (
  id: string,
): Promise<{ id: string; deleted: boolean }> => {
  const response = await api.delete<
    SuccessEnvelope<{ id: string; deleted: boolean }>
  >(`/staff/${id}`);
  return response.data.data;
};
