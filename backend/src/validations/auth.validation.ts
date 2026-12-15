import type {
  ForgotPasswordPayload,
  LoginPayload,
  RegisterUserInput,
  VerifyResetOtpPayload,
} from "../services/auth.service.js";
import { ValidationError } from "../middlewares/error.middleware.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_RE = /^\d{6}$/;

/**
 * Validates the signup request body.
 *
 * Returns the validated `RegisterUserInput` ready for the service.
 * Throws a `ValidationError` (status 400) with a descriptive message on
 * the first failed check.
 *
 * Rules:
 * - `name` / `restaurantName`: required, non-empty string
 * - `email`: required, valid email format
 * - `password`: required, at least 8 characters
 */
export function validateSignup(body: unknown): RegisterUserInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  // --- name ---
  if (typeof raw.name !== "string" || raw.name.trim() === "") {
    throw new ValidationError("name is required and must be a non-empty string");
  }

  // --- restaurantName ---
  if (
    typeof raw.restaurantName !== "string" ||
    raw.restaurantName.trim() === ""
  ) {
    throw new ValidationError(
      "restaurantName is required and must be a non-empty string",
    );
  }

  // --- email ---
  if (typeof raw.email !== "string" || !EMAIL_RE.test(raw.email)) {
    throw new ValidationError(
      "email is required and must be a valid email address",
    );
  }

  // --- password ---
  if (typeof raw.password !== "string" || raw.password.length < 8) {
    throw new ValidationError(
      "password is required and must be at least 8 characters",
    );
  }

  return {
    name: raw.name.trim(),
    restaurantName: raw.restaurantName.trim(),
    email: raw.email.trim().toLowerCase(),
    password: raw.password,
  };
}

/**
 * Validates the send-otp / verify-otp request bodies.
 *
 * - `email`: required, valid email format
 * - `otp` (verify): required, exactly 6 digits
 */
export function validateSendOtp(body: unknown): { email: string } {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;

  if (typeof raw.email !== "string" || !EMAIL_RE.test(raw.email)) {
    throw new ValidationError(
      "email is required and must be a valid email address",
    );
  }

  return { email: raw.email.trim().toLowerCase() };
}

export function validateVerifyOtp(body: unknown): { email: string; otp: string } {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;

  if (typeof raw.email !== "string" || !EMAIL_RE.test(raw.email)) {
    throw new ValidationError(
      "email is required and must be a valid email address",
    );
  }
  if (typeof raw.otp !== "string" || !OTP_RE.test(raw.otp)) {
    throw new ValidationError("otp is required and must be exactly 6 digits");
  }

  return { email: raw.email.trim().toLowerCase(), otp: raw.otp };
}

/**
 * Validates the login request body.
 *
 * Rules:
 * - `email`: required, valid email format
 * - `password`: required, non-empty string
 */
export function validateLogin(body: unknown): LoginPayload {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  if (typeof raw.email !== "string" || !EMAIL_RE.test(raw.email)) {
    throw new ValidationError(
      "email is required and must be a valid email address",
    );
  }
  if (typeof raw.password !== "string" || raw.password.trim() === "") {
    throw new ValidationError(
      "password is required and must be a non-empty string",
    );
  }

  return {
    email: raw.email.trim().toLowerCase(),
    password: raw.password,
  };
}

export interface StaffLoginPayload {
  restaurantSlug: string;
  email: string;
  password: string;
}

/**
 * Validates the staff-login request body (Phase 17).
 *
 * Rules:
 * - `restaurantSlug`: required non-empty string (staff emails are unique
 *   per restaurant, so the slug scopes the credential lookup server-side)
 * - `email`: required, valid email format (normalised to lowercase)
 * - `password`: required non-empty string
 */
export function validateStaffLogin(body: unknown): StaffLoginPayload {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;

  if (typeof raw.restaurantSlug !== "string" || raw.restaurantSlug.trim() === "") {
    throw new ValidationError("restaurantSlug is required");
  }
  if (typeof raw.email !== "string" || !EMAIL_RE.test(raw.email)) {
    throw new ValidationError(
      "email is required and must be a valid email address",
    );
  }
  if (typeof raw.password !== "string" || raw.password.trim() === "") {
    throw new ValidationError(
      "password is required and must be a non-empty string",
    );
  }

  return {
    restaurantSlug: raw.restaurantSlug.trim(),
    email: raw.email.trim().toLowerCase(),
    password: raw.password,
  };
}

/**
 * Validates the forgot-password request body.
 *
 * Rules:
 * - `email`: required, valid email format
 */
export function validateForgotPassword(
  body: unknown,
): ForgotPasswordPayload {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  if (typeof raw.email !== "string" || !EMAIL_RE.test(raw.email)) {
    throw new ValidationError(
      "email is required and must be a valid email address",
    );
  }

  return { email: raw.email.trim().toLowerCase() };
}

/**
 * Validates the verify-reset-otp request body.
 *
 * Rules:
 * - `email`: required, valid email format
 * - `otp`: required, exactly 6 digits
 */
export function validateVerifyResetOtp(
  body: unknown,
): VerifyResetOtpPayload {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  if (typeof raw.email !== "string" || !EMAIL_RE.test(raw.email)) {
    throw new ValidationError(
      "email is required and must be a valid email address",
    );
  }
  if (typeof raw.otp !== "string" || !OTP_RE.test(raw.otp)) {
    throw new ValidationError("otp is required and must be exactly 6 digits");
  }

  return {
    email: raw.email.trim().toLowerCase(),
    otp: raw.otp,
  };
}

/**
 * Validates the reset-password request body.
 *
 * Rules:
 * - `resetToken`: required, non-empty string
 * - `password`: required, at least 8 characters
 */
export function validateResetPassword(
  body: unknown,
): { resetToken: string; password: string } {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  if (typeof raw.resetToken !== "string" || raw.resetToken.trim() === "") {
    throw new ValidationError(
      "resetToken is required and must be a non-empty string",
    );
  }
  if (typeof raw.password !== "string" || raw.password.length < 8) {
    throw new ValidationError(
      "password is required and must be at least 8 characters",
    );
  }

  return {
    resetToken: raw.resetToken,
    password: raw.password,
  };
}
