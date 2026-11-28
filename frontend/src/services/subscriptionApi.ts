import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export type SubscriptionStatus =
  | "TRIALING"
  | "ACTIVE"
  | "EXPIRED"
  | "CANCELLED";

export interface Plan {
  id: string;
  key: string; // e.g. "FREE_TRIAL" | "BASIC" | "PRO"
  name: string; // e.g. "Free Trial" | "Basic" | "Pro"
  priceInr: number;
  tagline: string;
  maxTables: number | null;
  maxMenuItems: number | null;
}

export interface SubscriptionView {
  status: SubscriptionStatus;
  planKey: string;
  planName: string;
  priceInr: number;
  startsAt: string;
  endsAt: string | null;
  trialDaysRemaining: number;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toSubscriptionApiError(err: unknown): {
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
 * GET /plans → every plan in the catalog, ordered by price.
 *
 * The subscriptionRouter is mounted at /api (NOT /api/subscription), so the
 * relative paths below resolve to /api/plans, /api/subscription, etc.
 */
export const listPlans = async (): Promise<Plan[]> => {
  const response = await api.get<SuccessEnvelope<Plan[]>>("/plans");
  return response.data.data;
};

/**
 * GET /subscription → the authenticated owner's current subscription view.
 */
export const getMySubscription = async (): Promise<SubscriptionView> => {
  const response = await api.get<SuccessEnvelope<SubscriptionView>>(
    "/subscription",
  );
  return response.data.data;
};

/**
 * POST /subscription/change → switch the owner's plan.
 *
 * - In development the backend switches the plan directly and returns the
 *   updated subscription view.
 * - In production the backend returns 501 ("Payments not enabled yet") so
 *   callers can show a "payment gateway not connected" state.
 *
 * The backend upper-cases the planKey, so callers can pass either the
 * catalog key (FREE_TRIAL / BASIC / PRO) or a plain display name (FREE /
 * BASIC / PRO) — the validator normalises it.
 */
export const changeSubscription = async (
  planKey: string,
): Promise<SubscriptionView> => {
  const response = await api.post<SuccessEnvelope<SubscriptionView>>(
    "/subscription/change",
    { planKey },
  );
  return response.data.data;
};
