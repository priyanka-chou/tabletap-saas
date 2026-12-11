import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

export interface AdminRestaurant {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  address: string | null;
  status: "Active" | "Suspended";
  createdAt: string;
  ownerName: string;
  ownerEmail: string;
  subscription: AdminSubscription | null;
}

export interface PaginatedRestaurants {
  restaurants: AdminRestaurant[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminSubscription {
  id: string;
  restaurantId: string;
  planId: string;
  status: "TRIALING" | "ACTIVE" | "EXPIRED" | "CANCELLED";
  startsAt: string;
  endsAt: string | null;
  plan: {
    key: string;
    name: string;
    priceInr: number;
  };
}

/**
 * A plan-change request as seen by the super admin. Mirrors the backend's
 * PlanChangeRequest model (plan/restaurant expanded).
 */
export interface AdminPlanChangeRequest {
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

export interface AdminActivity {
  restaurantCount: number;
  suspendedRestaurantCount: number;
  activeSubscriptionCount: number;
  expiredSubscriptionCount: number;
  recentOrders30d: number;
  recentRevenue30d: number;
  /** True when ADMIN_EMAIL is configured server-side (address never exposed). */
  adminConfigured: boolean;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

export function toAdminApiError(err: unknown): {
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
 * GET /admin/restaurants
 *
 * Every registered restaurant, with owner + subscription. Supports
 * optional search, status filter, and pagination. Requires the caller to
 * be the configured super admin (ADMIN_EMAIL). A non-admin receives a
 * 403 from the backend.
 */
export const getAdminRestaurants = async ({
  search,
  status,
  page,
  limit,
}: {
  search?: string;
  status?: "Active" | "Suspended";
  page?: number;
  limit?: number;
} = {}): Promise<PaginatedRestaurants> => {
  const response = await api.get<SuccessEnvelope<PaginatedRestaurants>>(
    "/admin/restaurants",
    { params: { search, status, page, limit } },
  );
  return response.data.data;
};

/**
 * PATCH /admin/restaurants/:id/status
 *
 * Flip a restaurant's lifecycle status between "Active" and "Suspended".
 * A suspended restaurant's owner is blocked from the next authenticated
 * request.
 */
export const setRestaurantStatus = async (
  id: string,
  status: "Active" | "Suspended",
): Promise<AdminRestaurant> => {
  const response = await api.patch<SuccessEnvelope<AdminRestaurant>>(
    `/admin/restaurants/${id}/status`,
    { status },
  );
  return response.data.data;
};

/**
 * GET /admin/subscriptions
 *
 * Every subscription with its plan + restaurant. Useful for spotting
 * expired trials and un-upgraded restaurants.
 */
export const getAdminSubscriptions = async (): Promise<
  Array<AdminSubscription & { restaurant: { name: string; slug: string } }>
> => {
  const response =
    await api.get<
      SuccessEnvelope<
        Array<AdminSubscription & { restaurant: { name: string; slug: string } }>
      >
    >("/admin/subscriptions");
  return response.data.data;
};

/**
 * GET /admin/activity
 *
 * A single, cheap dashboard of platform-wide numbers (restaurant count,
 * subscription mix, 30-day orders + revenue).
 */
export const getAdminActivity = async (): Promise<AdminActivity> => {
  const response =
    await api.get<SuccessEnvelope<AdminActivity>>("/admin/activity");
  return response.data.data;
};

/**
 * POST /admin/restaurants/:id/plan → super admin directly assigns/changes a
 * restaurant's plan (manual activation after payment verification).
 *
 * The backend returns the subscription (with its plan) directly in the
 * envelope's `data` field — there is no nested `subscription` wrapper.
 */
export const assignRestaurantPlan = async (
  id: string,
  planKey: string,
): Promise<AdminSubscription> => {
  const response = await api.post<SuccessEnvelope<AdminSubscription>>(
    `/admin/restaurants/${id}/plan`,
    { planKey },
  );
  return response.data.data;
};

/**
 * GET /admin/plan-change-requests?status=PENDING → every plan-change
 * request, optionally filtered by status.
 */
export const getPlanChangeRequests = async (
  status?: "PENDING" | "APPROVED" | "REJECTED",
): Promise<AdminPlanChangeRequest[]> => {
  const response = await api.get<SuccessEnvelope<AdminPlanChangeRequest[]>>(
    "/admin/plan-change-requests",
    { params: status ? { status } : undefined },
  );
  return response.data.data;
};

/**
 * POST /admin/plan-change-requests/:id/approve → approve a pending request
 * and activate the restaurant's plan.
 */
export const approvePlanChangeRequest = async (
  id: string,
  adminNote?: string | null,
): Promise<{
  request: AdminPlanChangeRequest;
  subscription: unknown;
}> => {
  const response = await api.post<SuccessEnvelope<{
    request: AdminPlanChangeRequest;
    subscription: unknown;
  }>>(`/admin/plan-change-requests/${id}/approve`, { adminNote });
  return response.data.data;
};

/**
 * POST /admin/plan-change-requests/:id/reject → reject a pending request
 * (a rejection reason is required).
 */
export const rejectPlanChangeRequest = async (
  id: string,
  adminNote: string,
): Promise<AdminPlanChangeRequest> => {
  const response = await api.post<SuccessEnvelope<AdminPlanChangeRequest>>(
    `/admin/plan-change-requests/${id}/reject`,
    { adminNote },
  );
  return response.data.data;
};
