import jwt from "jsonwebtoken";
import { AppError } from "../error/AppError.js";

/**
 * generateToken — signs a JWT for an authenticated user.
 *
 * Reads the signing secret and expiry from the process environment so no
 * secrets are hardcoded. Fails with a clear 500 AppError if JWT_SECRET
 * is missing, making misconfiguration impossible to silently ship.
 *
 * @param payload    the claims to embed (typically { id, name, email, role })
 * @param expiresIn  optional override for the token lifetime; when omitted
 *                   the JWT_EXPIRES_IN env var (default "1d") is used.
 * @returns a signed JWT string
 */
export function generateToken(
  payload: Record<string, unknown>,
  expiresIn?: string,
): string {
  const secret = process.env.JWT_SECRET;
  const resolvedExpiry = expiresIn ?? process.env.JWT_EXPIRES_IN ?? "1d";

  if (!secret) {
    throw new AppError(
      "JWT_SECRET is not configured. Add it to your environment variables.",
      500,
    );
  }

  return jwt.sign(payload, secret, {
    expiresIn: resolvedExpiry as jwt.SignOptions["expiresIn"],
  });
}

/**
 * The httpOnly cookie options shared by login (set) and logout (clear).
 *
 * - `secure` is only true in production (cookies must be HTTPS there).
 * - `sameSite` is "none" in production (cross-origin, credentials: include)
 *   and "lax" otherwise (same-origin dev flows).
 * - `maxAge` is one day, matching the JWT lifetime.
 */
export function getAuthCookieOptions() {
  const isProduction = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? ("none" as const) : ("lax" as const),
    maxAge: 24 * 60 * 60 * 1000, // 1 day, in ms
  };
}
