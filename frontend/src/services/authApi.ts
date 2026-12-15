import api from "./api";
import { storeToken, clearToken } from "../utils/authSession";

// ── Types ────────────────────────────────────────────────────────────────

export interface AuthUser {
  id: string;
  name: string;
  restaurantName: string;
  email: string;
  role: string;
  isVerified: boolean;
  createdAt: string;
  /** Phase 17: principal kind from /auth/me ("owner" for legacy owners). */
  kind?: "owner" | "staff";
  /** Canonical staff role key (Phase 17), present for staff principals. */
  staffRole?: "MANAGER" | "WAITER" | "KITCHEN" | "CASHIER";
  restaurantId?: string;
}

/** Safe staff descriptor returned by POST /auth/staff/login (Phase 17). */
export interface StaffPrincipal {
  id: string;
  name: string;
  email: string;
  kind: "staff";
  staffRole: "MANAGER" | "WAITER" | "KITCHEN" | "CASHIER";
  restaurantId: string;
}

/**
 * Outcome of the signup endpoint. The backend always issues + emails an
 * OTP as part of /auth/signup; the `kind` field tells the caller whether
 * the account was brand-new ("created") or an unverified account that was
 * resumed ("resumed"). Both cases proceed to the OTP screen.
 */
export interface SignupResult {
  kind: "created" | "resumed";
  email: string;
}

interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

/** Error shape returned by the axios client on a non-2xx response. */
export interface ApiError {
  status: number;
  message: string;
  /** Present when the backend returned a 429 cooldown; seconds to wait. */
  retryAfterSeconds?: number;
}

/**
 * Extract a friendly ApiError from an unknown catch value.
 *
 * - 429: parse the "Please wait Ns" message to get retryAfterSeconds.
 * - 409: pass through the backend message (e.g. "Email already registered").
 * - anything else: generic message.
 */
export function toApiError(err: unknown): ApiError {
  const axiosErr = err as {
    response?: { status?: number; data?: { message?: string } };
    message?: string;
  };
  const status = axiosErr.response?.status ?? 0;
  const message =
    axiosErr.response?.data?.message ??
    axiosErr.message ??
    "Something went wrong. Please try again.";

  if (status === 429) {
    // The backend returns "Please wait 42s before requesting another OTP."
    const m = message.match(/wait (\d+)s/);
    return {
      status,
      message,
      retryAfterSeconds: m ? Number(m[1]) : 60,
    };
  }
  return { status, message };
}

// ── Signup ───────────────────────────────────────────────────────────────

/**
 * POST /auth/signup
 *
 * Creates (or resumes) a user account and sends a SIGNUP OTP.
 *
 * - New email → 201, kind="created".
 * - Existing unverified email → 200, kind="resumed".
 * - Existing verified email → 409 "Email already registered. Please login."
 * - Cooldown not elapsed → 429 "Please wait Ns before requesting another OTP."
 *
 * The returned kind is what the frontend uses to decide whether to
 * navigate to the OTP screen with a "resumed" or "created" banner.
 */
export const signup = async (payload: {
  name: string;
  restaurantName: string;
  email: string;
  password: string;
}): Promise<SignupResult> => {
  const response = await api.post<SuccessEnvelope<null>>(
    "/auth/signup",
    payload,
  );

  // The backend only stages the signup (PendingUser) and returns data: null.
  // The real user is created after the OTP is verified, so there is no user
  // object to read here. 201 → created; 200 → resumed.
  return {
    kind: response.status === 201 ? "created" : "resumed",
    email: payload.email.trim().toLowerCase(),
  };
};

// ── Send OTP ─────────────────────────────────────────────────────────────

/**
 * POST /auth/send-otp
 *
 * Triggers the backend to generate and email a 6-digit SIGNUP OTP to the
 * given address. The code is never returned to the client.
 */
export const sendOtp = async (email: string): Promise<void> => {
  await api.post<SuccessEnvelope>("/auth/send-otp", { email });
};

// ── Verify OTP ───────────────────────────────────────────────────────────

/**
 * POST /auth/verify-otp
 *
 * Validates the 6-digit code. On success the user's isVerified flag is
 * flipped and the OTP row is deleted server-side.
 */
export const verifyOtp = async (email: string, otp: string): Promise<void> => {
  await api.post<SuccessEnvelope>("/auth/verify-otp", { email, otp });
};

// ── Login ────────────────────────────────────────────────────────────────

/**
 * POST /auth/login
 *
 * Authenticates with email + password. On success the JWT returned by the
 * backend is persisted via storeToken() so ProtectedRoute can gate routes.
 */
export const login = async (
  email: string,
  password: string,
): Promise<AuthUser> => {
  const response = await api.post<SuccessEnvelope<{ token: string; user: AuthUser }>>("/auth/login", {
    email,
    password,
  });

  const { token, user } = response.data.data;
  storeToken(token);
  return user;
};

/**
 * POST /auth/staff/login  (Phase 17)
 *
 * Slug-scoped staff login on the SAME shared Axios client/session flow
 * as owner login — the returned staff JWT is stored identically; only
 * the backend principal behind it differs.
 */
export const staffLogin = async (
  restaurantSlug: string,
  email: string,
  password: string,
): Promise<StaffPrincipal> => {
  const response = await api.post<
    SuccessEnvelope<{ token: string; staff: StaffPrincipal }>
  >("/auth/staff/login", { restaurantSlug, email, password });

  const { token, staff } = response.data.data;
  storeToken(token);
  return staff;
};

// ── Get current user ─────────────────────────────────────────────────────

/**
 * GET /auth/me
 *
 * Requires a valid Bearer token (attached automatically by the Axios
 * interceptor). Returns the user's public record.
 */
export const getMe = async (): Promise<AuthUser> => {
  const response = await api.get<SuccessEnvelope<AuthUser>>("/auth/me");
  return response.data.data;
};

// ── Logout ───────────────────────────────────────────────────────────────

/**
 * POST /auth/logout
 *
 * The backend JWT strategy is stateless — there is no server-side session
 * to clear. This endpoint exists for API completeness. The frontend clears
 * the locally stored token regardless of the response.
 *
 * Also disconnects the shared Socket.IO connection (if any) so the
 * restaurant room the owner was seated in is dropped server-side — a
 * stale socket would keep receiving order events for a logged-out
 * session.
 */
export const logout = async (): Promise<void> => {
  try {
    await api.post("/auth/logout");
  } finally {
    // Always clear the local token, even if the API call fails.
    clearToken();
    // Drop the socket connection so the backend's room membership for
    // this user is released. This is a fire-and-forget import so the
    // logout flow does not stall on a slow socket disconnect.
    import("../services/socket").then(({ disconnectSocket }) => {
      disconnectSocket();
    });
  }
};

// ── Forgot-password flow ─────────────────────────────────────────────────

/**
 * POST /auth/forgot-password
 *
 * Sends a FORGOT_PASSWORD OTP to the given email. The response is always a
 * generic success so the API does not reveal whether the address is registered.
 */
export const forgotPassword = async (email: string): Promise<void> => {
  await api.post<SuccessEnvelope>("/auth/forgot-password", { email });
};

/**
 * POST /auth/verify-reset-otp
 *
 * Validates the reset OTP and returns a short-lived reset token (10 min).
 */
export const verifyResetOtp = async (
  email: string,
  otp: string,
): Promise<string> => {
  const response = await api.post<
    SuccessEnvelope<{ resetToken: string }>
  >("/auth/verify-reset-otp", { email, otp });
  return response.data.data.resetToken;
};

/**
 * POST /auth/reset-password
 *
 * Completes the password change using the short-lived reset token.
 */
export const resetPassword = async (
  resetToken: string,
  password: string,
): Promise<void> => {
  await api.post<SuccessEnvelope>("/auth/reset-password", {
    resetToken,
    password,
  });
};