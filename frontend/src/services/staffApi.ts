import api from "./api";

/**
 * Staff management API (Phase 17) — owner-only endpoints on the shared
 * Axios client. Password hashes never appear in responses (the backend
 * strips them); passwords are write-only (create / set-password).
 */

export type StaffRole =
  | "Manager"
  | "Waiter"
  | "Kitchen Staff"
  | "Cashier";

export interface StaffMember {
  id: string;
  restaurantId: string;
  name: string;
  email: string;
  phone: string | null;
  role: StaffRole;
  status: "Active" | "Inactive";
  createdAt: string;
  updatedAt: string;
}

export interface CreateStaffInput {
  name: string;
  email: string;
  role: StaffRole;
  phone?: string;
  status?: "Active" | "Inactive";
  password?: string;
}

export interface UpdateStaffInput {
  name?: string;
  email?: string;
  role?: StaffRole;
  phone?: string | null;
  status?: "Active" | "Inactive";
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toStaffApiError(err: unknown): { status: number; message: string } {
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

export const getStaff = async (): Promise<StaffMember[]> => {
  const response = await api.get<SuccessEnvelope<StaffMember[]>>("/staff");
  return response.data.data;
};

export const createStaff = async (
  data: CreateStaffInput,
): Promise<StaffMember> => {
  const response = await api.post<SuccessEnvelope<StaffMember>>("/staff", data);
  return response.data.data;
};

export const updateStaff = async (
  id: string,
  data: UpdateStaffInput,
): Promise<StaffMember> => {
  const response = await api.patch<SuccessEnvelope<StaffMember>>(
    `/staff/${id}`,
    data,
  );
  return response.data.data;
};

export const setStaffStatus = async (
  id: string,
  status: "Active" | "Inactive",
): Promise<StaffMember> => {
  const response = await api.patch<SuccessEnvelope<StaffMember>>(
    `/staff/${id}/status`,
    { status },
  );
  return response.data.data;
};

/** Owner-initiated password set/reset — revokes the staff member's sessions. */
export const setStaffPassword = async (
  id: string,
  password: string,
): Promise<StaffMember> => {
  const response = await api.post<SuccessEnvelope<StaffMember>>(
    `/staff/${id}/password`,
    { password },
  );
  return response.data.data;
};

export const deleteStaff = async (id: string): Promise<void> => {
  await api.delete(`/staff/${id}`);
};
