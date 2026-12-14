import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

import { AppError } from "../error/AppError.js";

export interface ResetUser {
  id: string;
  email: string;
}

/**
 * resetTokenMiddleware — verifies the short-lived password-reset token.
 *
 * Reads `body.resetToken`, verifies it as a JWT signed with JWT_SECRET,
 * and enforces that its `purpose` claim is exactly "password-reset" so a
 * normal login token can never be used as a reset token. On success the
 * decoded `{ id, email }` is attached to `req.resetUser` for the
 * downstream handler.
 *
 * All failures are thrown as `AppError` (401) so the global error
 * middleware produces a consistent response.
 */
export function resetTokenMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const resetToken = (req.body as { resetToken?: string } | undefined)
    ?.resetToken;

  if (!resetToken || typeof resetToken !== "string" || resetToken.trim() === "") {
    throw new AppError("resetToken is required", 400);
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new AppError(
      "JWT_SECRET is not configured. Add it to your environment variables.",
      500,
    );
  }

  let decoded: string | jwt.JwtPayload;
  try {
    // Pin HS256 — reset tokens are minted by generateToken (HS256 only).
    decoded = jwt.verify(resetToken, secret, { algorithms: ["HS256"] });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError("Reset token has expired", 401);
    }
    throw new AppError("Invalid reset token", 401);
  }

  const claims = decoded as jwt.JwtPayload;

  // A normal login token does not carry a "password-reset" purpose.
  if (claims.purpose !== "password-reset") {
    throw new AppError("Invalid reset token", 401);
  }

  const id = claims.id;
  const email = claims.email;
  if (typeof id !== "string" || typeof email !== "string") {
    throw new AppError("Malformed reset token", 401);
  }

  (req as { resetUser?: ResetUser }).resetUser = { id, email };

  next();
}
