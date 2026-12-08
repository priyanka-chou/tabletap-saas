import api from "./api";
import type { PublicOrderDetails } from "./publicMenuApi";

/**
 * Public (unauthenticated) customer order-tracking API.
 *
 * The tracking token is a bearer capability: whoever holds it can read the
 * public-safe status of exactly one order. It is sent in the request body
 * (not the URL) so it does not leak into server access logs. The response is
 * mapped to the same public-safe DTO used by order creation.
 */

interface SuccessEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
}

/** The canonical public order statuses returned by the backend. */
export const ORDER_TRACKING_STATUSES = [
  "New",
  "Preparing",
  "Ready",
  "Served",
  "Completed",
  "Cancelled",
] as const;

export type OrderTrackingStatus = (typeof ORDER_TRACKING_STATUSES)[number];

/**
 * Normalise the backend error into a status + message the tracking page can
 * branch on. `status === 0` means the request never reached the server
 * (network error / timeout), which the page treats as a transient failure.
 */
export function toOrderTrackingApiError(err: unknown): {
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

/**
 * Look up a single order by its raw tracking token. No auth required.
 */
export const trackPublicOrder = async (
  token: string,
): Promise<PublicOrderDetails> => {
  const response = await api.post<SuccessEnvelope<PublicOrderDetails>>(
    "/public/orders/track",
    { token },
  );
  return response.data.data;
};
