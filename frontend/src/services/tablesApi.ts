import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export type TableStatus = "Available" | "Occupied" | "Reserved";

export interface Table {
  id: string;
  number: number;
  capacity: number;
  status: TableStatus;
}

export interface CreateTableInput {
  number: number;
  capacity: number;
  status: TableStatus;
}

export interface UpdateTableInput {
  number?: number;
  capacity?: number;
  status?: TableStatus;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

/**
 * Extract a friendly error message from an unknown catch value,
 * mirroring the convention used in menuApi.ts.
 */
export function toTablesApiError(err: unknown): { status: number; message: string } {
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

export const getTables = async (): Promise<Table[]> => {
  const response = await api.get<SuccessEnvelope<Table[]>>("/tables");
  return response.data.data;
};

export const createTable = async (
  payload: CreateTableInput,
): Promise<Table> => {
  const response = await api.post<SuccessEnvelope<Table>>("/tables", payload);
  return response.data.data;
};

export const updateTable = async (
  id: string,
  payload: UpdateTableInput,
): Promise<Table> => {
  const response = await api.patch<SuccessEnvelope<Table>>(
    `/tables/${id}`,
    payload,
  );
  return response.data.data;
};

export const updateTableStatus = async (
  id: string,
  status: TableStatus,
): Promise<Table> => {
  const response = await api.patch<SuccessEnvelope<Table>>(
    `/tables/${id}/status`,
    { status },
  );
  return response.data.data;
};

export const deleteTable = async (
  id: string,
): Promise<{ id: string; deleted: boolean }> => {
  const response = await api.delete<SuccessEnvelope<{ id: string; deleted: boolean }>>(
    `/tables/${id}`,
  );
  return response.data.data;
};
