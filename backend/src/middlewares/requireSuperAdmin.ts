import type { NextFunction, Request, Response } from "express";

import { AppError } from "../error/AppError.js";

/**
 * Super-admin guard middleware.
 *
 * TableTap's platform operator (the "super admin") is identified by the
 * ADMIN_EMAIL environment variable: a single, operator-controlled email
 * address that is *not* a row in the `users` table (the user may not even
 * exist yet — the operator's real login is still an OWNER account on some
 * restaurant, which is exactly the user they should use). This design
 * keeps the admin surface as small as possible:
 *
 *   - One admin, identified by a fixed email (no second admin role in the
 *     users table, no admin password to manage, no admin seed row).
 *   - The guard runs *after* the standard `authenticate` middleware, so
 *     the JWT is already verified. It then checks that the token's
 *     `email` claim equals ADMIN_EMAIL; any other user gets a 403.
 *
 * Failing closed on missing/misconfigured env is deliberate: a
 * deployment without ADMIN_EMAIL set simply has no admin endpoints
 * working (the operator must set it before deploying the panel).
 *
 * @returns a middleware that throws AppError (403) when the caller is
 *   not the configured super admin.
 */
export function requireSuperAdmin(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

  // The admin identity is operator-controlled via env. When unset, the
  // admin endpoints are simply unavailable — the 503 message tells the
  // operator what to fix without leaking any account details.
  if (!adminEmail) {
    next(new AppError("Admin access is not configured on this server", 503));
    return;
  }

  // req.user is populated by the `authenticate` middleware that must run
  // first. A malformed token / missing req.user is a 401 (not a 403) so
  // the client can distinguish "you're not even logged in" from "you're
  // logged in but not an admin".
  const user = req.user;
  if (!user) {
    next(new AppError("Authentication required", 401));
    return;
  }

  // Phase 17: staff principals are NEVER super admins, even if a staff
  // record somehow carried the operator's email — platform operations
  // are owner/super-admin only, enforced explicitly and fail-closed.
  if (req.principal?.kind === "staff") {
    next(new AppError("Super admin access required", 403));
    return;
  }

  // The JWT payload carries the email claim from login time. Use it —
  // re-querying the DB here would be redundant (authenticate already
  // verified the signature and claims).
  const userEmail =
    typeof user.email === "string" ? user.email.trim().toLowerCase() : "";

  if (userEmail !== adminEmail) {
    // 403, not 401: the user IS authenticated, just not the admin.
    next(new AppError("Super admin access required", 403));
    return;
  }

  next();
}

