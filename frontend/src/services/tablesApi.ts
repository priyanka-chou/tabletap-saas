import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export type TableStatus = "Available" | "Occupied" | "Reserved";

export interface Table {
  id: string;
  number: number;
  capacity: number;
  status: TableStatus;
  enabled: boolean;
  /** Random, unique QR token — the value a customer scans to reach this table. */
  qrToken: string;
}

export interface CreateTableInput {
  number: number;
  capacity: number;
  status: TableStatus;
  enabled?: boolean;
}

export interface UpdateTableInput {
  number?: number;
  capacity?: number;
  status?: TableStatus;
  enabled?: boolean;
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

/**
 * Issue a brand-new QR token for a table, invalidating the old one.
 * Used when a QR code is lost / compromised or the owner wants a fresh code.
 */
export const regenerateTableQr = async (
  id: string,
): Promise<Table> => {
  const response = await api.post<SuccessEnvelope<Table>>(
    `/tables/${id}/regenerate-qr`,
  );
  return response.data.data;
};

/** Fast-path enable/disable for the toggle on the Tables page. */
export const updateTableEnabled = async (
  id: string,
  enabled: boolean,
): Promise<Table> => {
  const response = await api.patch<SuccessEnvelope<Table>>(
    `/tables/${id}`,
    { enabled },
  );
  return response.data.data;
};
