import type { NextFunction, Request, Response } from "express";
import type {
  ForgotPasswordPayload,
  LoginPayload,
  RegisterUserInput,
  VerifyResetOtpPayload,
} from "../services/auth.service.js";
import {
  registerUser,
  createSignupOtp,
  verifyOtp,
  loginUser,
  getCurrentUserFull,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  revokeAllSessions,
  revokeStaffSessions,
  loginStaff,
  loginCookieOptions,
} from "../services/auth.service.js";
import { staffRepository } from "../repositories/staff.repository.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { AppError } from "../error/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { successResponse } from "../utils/apiResponse.js";

// ─── register ──────────────────────────────────────────────────────────────

/**
 * POST /auth/signup
 *
 * Reads the signup payload from the request body (already validated by the
 * validation middleware), delegates to the auth service, and returns the
 * success envelope. The service upserts the pending row and returns null;
 * the OTP is issued by the separate /auth/send-otp endpoint.
 */
export const register = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { name, restaurantName, email, password } = req.body as RegisterUserInput;

    await registerUser({ name, restaurantName, email, password });

    successResponse(
      res,
      201,
      "Account created. Please verify your email to finish signup.",
    );
  },
);

// ─── sendOtp ───────────────────────────────────────────────────────────────

/**
 * POST /auth/send-otp
 *
 * Reads the email from the request body, asks the auth service to create
 * + send a REGISTRATION OTP, and returns a simple success envelope. The
 * generated code is never returned to the client.
 */
export const sendOtp = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { email } = req.body as { email: string };

    await createSignupOtp(email);

    successResponse(res, 200, "OTP generated successfully");
  },
);

// ─── verifyOtp ─────────────────────────────────────────────────────────────

/**
 * POST /auth/verify-otp
 *
 * Reads the email and the code the user entered, delegates to the auth
 * service to verify (and promote the pending user on success), and returns
 * a success envelope.
 */
export const verifyOtpHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { email, otp } = req.body as { email: string; otp: string };

    await verifyOtp(email, otp);

    successResponse(res, 200, "OTP verified successfully");
  },
);

// ─── login ─────────────────────────────────────────────────────────────────

/**
 * POST /auth/login
 *
 * Reads the login payload, delegates to the auth service to authenticate,
 * sets the JWT as an httpOnly cookie, and returns the safe user record in
 * the standard success envelope. The cookie is how downstream
 * authenticate-protected routes stay logged in.
 */
export const login = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { email, password } = req.body as LoginPayload;

    const { token, user } = await loginUser({ email, password });

    const cookieOpts = loginCookieOptions();
    res.cookie("token", token, cookieOpts);

    successResponse(res, 200, "Login successful", { token, user });
  },
);

/**
 * POST /auth/staff/login  (Phase 17)
 *
 * Staff-scoped login: resolves the restaurant by slug, then the staff
 * record by (restaurantId, email). Sets the same httpOnly cookie as
 * owner login and returns the token plus a safe staff descriptor.
 * Credential failures are a single generic 401 from the service.
 */
export const staffLogin = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { restaurantSlug, email, password } = req.body as {
      restaurantSlug: string;
      email: string;
      password: string;
    };

    const { token, staff } = await loginStaff({ restaurantSlug, email, password });

    const cookieOpts = loginCookieOptions();
    res.cookie("token", token, cookieOpts);

    successResponse(res, 200, "Login successful", { token, staff });
  },
);

// ─── getCurrentUser ────────────────────────────────────────────────────────

/**
 * GET /auth/me
 *
 * Requires a valid `token` cookie (enforced by the authenticate
 * middleware). Returns the authenticated user's safe record plus their
 * restaurant and current subscription/plan so the frontend can hydrate
 * its session in one call.
 */
export const getCurrentUserHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }

    // Phase 17: staff principals get a staff-shaped descriptor (never the
    // owner record). Identity/tenancy come from the authenticated
    // principal resolved server-side in `authenticate`.
    if (req.principal?.kind === "staff") {
      const staff = await staffRepository.findStaffById(req.principal.id);
      if (!staff) {
        throw new AppError("Authentication required", 401);
      }
      const restaurant =
        await restaurantRepository.findRestaurantById(staff.restaurantId);
      const subscription = restaurant
        ? await restaurantRepository.findSubscriptionByRestaurantId(
            restaurant.id,
          )
        : null;
      successResponse(res, 200, "Current user fetched successfully", {
        id: staff.id,
        name: staff.name,
        email: staff.email,
        role: "STAFF",
        kind: "staff",
        staffRole: req.principal.staffRole,
        restaurantId: staff.restaurantId,
        restaurantName: restaurant?.name ?? "",
        isVerified: true,
        restaurant: restaurant
          ? {
              id: restaurant.id,
              name: restaurant.name,
              slug: restaurant.slug,
              description: restaurant.description ?? null,
              logoUrl: restaurant.logoUrl,
            }
          : null,
        subscription,
      });
      return;
    }

    // getCurrentUserFull already returns the user object itself (with
    // restaurant + subscription). The frontend's getMe() reads response.data.data
    // as the user, so send it directly, not wrapped in { user }.
    const user = await getCurrentUserFull(req.user.id);

    successResponse(res, 200, "Current user fetched successfully", {
      ...user,
      kind: "owner",
      principal: req.principal
        ? {
            kind: req.principal.kind,
            id: req.principal.id,
            restaurantId: req.principal.restaurantId,
          }
        : undefined,
    });
  },
);

// ─── forgotPassword ────────────────────────────────────────────────────────

/**
 * POST /auth/forgot-password
 *
 * Reads the email from the request body and asks the auth service to
 * initiate the password-reset flow. The response is always a generic
 * success so the client cannot enumerate registered addresses.
 */
export const forgotPasswordHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { email } = req.body as ForgotPasswordPayload;

    await forgotPassword({ email });

    successResponse(res, 200, "Password reset OTP sent successfully");
  },
);

// ─── verifyResetOtp ────────────────────────────────────────────────────────

/**
 * POST /auth/verify-reset-otp
 *
 * Reads the email and the 6-digit reset code, delegates to the auth
 * service to verify it, and returns a short-lived reset token that the
 * client uses to complete the password change.
 */
export const verifyResetOtpHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { email, otp } = req.body as VerifyResetOtpPayload;

    const { resetToken } = await verifyResetOtp({ email, otp });

    successResponse(res, 200, "Reset OTP verified successfully", {
      resetToken,
    });
  },
);

// ─── resetPassword ─────────────────────────────────────────────────────────

/**
 * POST /auth/reset-password
 *
 * The resetTokenMiddleware has already verified body.resetToken (its
 * signature, expiry, and purpose claim) and attached req.resetUser. This
 * handler delegates to the service to hash + persist the new password.
 */
export const resetPasswordHandler = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { resetToken, password } = req.body as {
      resetToken: string;
      password: string;
    };
    const resetUser = (req as { resetUser?: { id: string } }).resetUser;

    if (!resetUser) {
      throw new AppError("Invalid reset token", 401);
    }

    await resetPassword(resetUser.id, password, resetToken);

    successResponse(res, 200, "Password reset successfully");
  },
);

// ─── logout ────────────────────────────────────────────────────────────────

/**
 * POST /auth/logout  (behind `authenticate`)
 *
 * Revoke-all semantics (Phase 16): bumps the user's tokenVersion so EVERY
 * previously issued JWT for the account — all devices, plus any copied
 * Bearer token — fails verification immediately, disconnects the user's
 * live sockets, and clears the httpOnly cookie. The presented token
 * itself is thereby consumed. (An already-expired token gets a 401 from
 * `authenticate` before reaching here; the frontend clears its local
 * session state in a `finally` regardless, so logout UX is unchanged.)
 */
export const logout = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError("Authentication required", 401);
    }
    // Phase 17: staff principals revoke their staff sessions; owners the
    // user sessions. Both bump tokenVersion + sever live sockets.
    if (req.principal?.kind === "staff") {
      await revokeStaffSessions(req.principal.id);
    } else {
      await revokeAllSessions(userId);
    }

    const cookieOpts = loginCookieOptions();
    res.clearCookie("token", cookieOpts);

    successResponse(res, 200, "Logout successful");
  },
);
