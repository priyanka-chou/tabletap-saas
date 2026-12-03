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

export interface AdminActivity {
  restaurantCount: number;
  suspendedRestaurantCount: number;
  activeSubscriptionCount: number;
  expiredSubscriptionCount: number;
  recentOrders30d: number;
  recentRevenue30d: number;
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
 * Every registered restaurant, with owner + subscription. Requires the
 * caller to be the configured super admin (ADMIN_EMAIL). A non-admin
 * receives a 403 from the backend.
 */
export const getAdminRestaurants = async (): Promise<AdminRestaurant[]> => {
  const response =
    await api.get<SuccessEnvelope<AdminRestaurant[]>>("/admin/restaurants");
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
