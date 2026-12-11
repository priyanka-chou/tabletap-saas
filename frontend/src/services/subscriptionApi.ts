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

export interface PlanChangeRequest {
  id: string;
  restaurantId: string;
  planId: string;
  paymentReference: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewedBy: string | null;
  reviewedAt: string | null;
  adminNote: string | null;
  createdAt: string;
  updatedAt: string;
  plan: {
    id: string;
    key: string;
    name: string;
    priceInr: number;
  };
  restaurant: {
    id: string;
    name: string;
    slug: string;
  };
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
 *
 * Resolves to `null` (HTTP 200, `data: null`) when the restaurant exists
 * but no subscription has been assigned yet, rather than rejecting with
 * a 404. Genuine errors (401, 404 "Restaurant not found", 500, network…)
 * still reject.
 */
export const getMySubscription = async (): Promise<SubscriptionView | null> => {
  const response = await api.get<SuccessEnvelope<SubscriptionView | null>>(
    "/subscription",
  );
  return response.data.data;
};

/**
 * POST /subscription/request-change → record a plan-change request for the
 * authenticated owner's restaurant.
 *
 * Body: `{ planKey: string, paymentReference?: string }`.
 *
 * The request is stored in PENDING state — the subscription is NOT modified.
 * Only the super admin can approve it (after manually verifying the payment
 * received externally, e.g. cash or bank transfer).
 *
 * The backend upper-cases the planKey, so callers can pass either the
 * catalog key (FREE_TRIAL / BASIC / PRO) or a plain display name.
 */
export const requestPlanChange = async (
  planKey: string,
  paymentReference?: string | null,
): Promise<PlanChangeRequest> => {
  const response = await api.post<SuccessEnvelope<PlanChangeRequest>>(
    "/subscription/request-change",
    { planKey, paymentReference },
  );
  return response.data.data;
};

/**
 * GET /subscription/requests → the authenticated owner's plan-change
 * requests for their own restaurant, newest first.
 */
export const getMyPlanChangeRequests = async (): Promise<
  PlanChangeRequest[]
> => {
  const response = await api.get<SuccessEnvelope<PlanChangeRequest[]>>(
    "/subscription/requests",
  );
  return response.data.data;
};
