import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

import { AppError } from "../error/AppError.js";
import { authRepository } from "../repositories/auth.repository.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import { staffRepository } from "../repositories/staff.repository.js";
import type { AuthUser } from "../types/auth-user.js";
import { mapStaffRole } from "../types/auth-user.js";
import type { Restaurant } from "../generated/prisma/client.js";

// The active implementation accepts the JWT from either the Authorization
// header (the frontend's Bearer strategy) or the httpOnly `token` cookie
// (set at login), and after verifying the signature re-checks the user's
// restaurant status so a super admin's suspension blocks the account
// immediately on the next authenticated request (not just at login time).

/**
 * Extract the JWT from a request. Reads the Authorization header first,
 * then the httpOnly `token` cookie as a fallback.
 */
function extractToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    const bearer = header.slice(7).trim();
    if (bearer) return bearer;
  }

  const cookies = (req as { cookies?: Record<string, unknown> }).cookies;
  const cookieToken = cookies?.token;
  return typeof cookieToken === "string" && cookieToken ? cookieToken : undefined;
}

/**
 * authenticate — JWT verification middleware.
 *
 * Verifies the JWT (Bearer header or `token` cookie) against the same
 * JWT_SECRET used by generateToken, and attaches the decoded claims to
 * `req.user`. All failures are thrown as `AppError` with status 401 so the
 * global error middleware produces a consistent `{ success: false, message }`
 * response.
 *
 * After verifying the signature, a quick re-check of the user's restaurant
 * status is performed so a super admin's suspension blocks the account
 * immediately on the next authenticated request (not just at login time).
 * A suspended user's JWT would otherwise stay valid until expiry.
 *
 * @throws AppError (401) on missing/invalid/expired token.
 * @throws AppError (403) when the user's restaurant is suspended.
 */
export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  // 1. Extract the JWT (Authorization header first, then cookie).
  const token = extractToken(req);
  if (!token) {
    throw new AppError("Authentication required", 401);
  }

  // 2. Verify the signature and expiry using the same secret as generateToken.
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    // Server misconfiguration — 500, not a client error.
    throw new AppError(
      "JWT_SECRET is not configured. Add it to your environment variables.",
      500,
    );
  }

  let decoded: string | jwt.JwtPayload;
  try {
    // Pin HS256 — the only algorithm generateToken issues — so tokens
    // presenting any other alg (including "none") are rejected.
    decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError("Token has expired", 401);
    }
    if (err instanceof jwt.JsonWebTokenError) {
      throw new AppError("Invalid authentication token", 401);
    }
    // Any other verification failure (bad signature, wrong algorithm, etc.)
    throw new AppError("Invalid authentication token", 401);
  }

  // jwt.verify returns a string only for "none" algorithm tokens;
  // jsonwebtoken's default configuration never produces that shape, so
  // after the checks above `decoded` is guaranteed to be a JwtPayload object.
  const claims = decoded as jwt.JwtPayload;

  // 3. Extract and validate the expected claims.
  const id = claims.id;
  const name = claims.name;
  const email = claims.email;
  const role = claims.role;

  if (typeof id !== "string" || typeof email !== "string") {
    throw new AppError("Malformed token payload", 401);
  }

  // 3a. Staff principal branch (Phase 17): selected ONLY by the explicit
  // `kind: "staff"` claim (never inferred from other fields). Identity and
  // tenancy are resolved from the Staff DB row — a client-supplied
  // restaurantId claim is never trusted. Staff get the same suspension +
  // subscription-expiry gates as owners; there is no super-admin exemption
  // for staff (the exemption is an owner-email property).
  if (claims.kind === "staff") {
    try {
      const staff = await staffRepository.findStaffById(id);
      if (!staff || staff.status !== "Active") {
        throw new AppError("Invalid authentication token", 401);
      }
      const staffClaimVersion =
        typeof claims.tv === "number" ? claims.tv : 1;
      if (staffClaimVersion !== staff.tokenVersion) {
        throw new AppError("Invalid authentication token", 401);
      }
      const staffRestaurant = await restaurantRepository.findRestaurantById(
        staff.restaurantId,
      );
      if (!staffRestaurant) {
        throw new AppError("Invalid authentication token", 401);
      }
      if (staffRestaurant.status !== "Active") {
        throw new AppError(
          "Your account has been suspended by the administrator.",
          403,
        );
      }
      const isBillingPath =
        req.path === "/api/plans" ||
        req.path === "/plans" ||
        req.path === "/api/subscription" ||
        req.path.startsWith("/api/subscription/") ||
        req.path === "/subscription" ||
        req.path.startsWith("/subscription/");
      if (!isBillingPath) {
        const sub = await restaurantRepository.findSubscriptionByRestaurantId(
          staff.restaurantId,
        );
        if (sub) {
          const isExpired =
            sub.status === "EXPIRED" ||
            sub.status === "CANCELLED" ||
            (sub.endsAt !== null && sub.endsAt.getTime() < Date.now());
          if (isExpired) {
            throw new AppError(
              "Your subscription has expired. Renew your plan to keep using TableTap.",
              403,
            );
          }
        }
      }
      req.user = {
        id: staff.id,
        name: staff.name,
        email: staff.email,
        role: "STAFF",
      } as unknown as AuthUser;
      req.principal = {
        kind: "staff",
        id: staff.id,
        email: staff.email,
        name: staff.name,
        restaurantId: staff.restaurantId,
        staffRole: mapStaffRole(staff.role),
      };
      next();
      return;
    } catch (err) {
      if (err instanceof AppError) throw err;
      console.error("[authenticate] staff check failed:", err);
      throw new AppError("Authentication failed", 500);
    }
  }

  // 3b. Session-revocation check (Phase 16): the token's `tv` claim must
  // match users.tokenVersion. Password reset and logout bump the version,
  // which instantly revokes every previously issued token (all devices,
  // plus any copied Bearer token). A missing/deleted user row is a 401 —
  // previously such a token passed on signature+claims alone until expiry.
  //
  // Backward compat (documented 24h cutoff): tokens issued before this
  // change carry no `tv` claim and are treated as version 1. That bridge
  // is inherently time-bounded — those tokens expire within 1 day of
  // issuance, and they are rejected outright once the user's version has
  // been bumped past 1.
  let currentTokenVersion: number;
  try {
    const dbUser = await authRepository.findUserById(id);
    if (!dbUser) {
      throw new AppError("Invalid authentication token", 401);
    }
    currentTokenVersion = dbUser.tokenVersion;
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.error("[authenticate] token version check failed:", err);
    throw new AppError("Authentication failed", 500);
  }
  const claimVersion = typeof claims.tv === "number" ? claims.tv : 1;
  if (claimVersion !== currentTokenVersion) {
    throw new AppError("Invalid authentication token", 401);
  }

  // The configured super admin is identified by ADMIN_EMAIL (case-insensitive,
  // normalized). Their own restaurant's suspension must never lock them out
  // of the admin panel — they need to be able to log in and re-enable it.
  // Ordinary suspended owners are NOT exempt (isSuperAdmin is false for them).
  const isSuperAdmin =
    typeof process.env.ADMIN_EMAIL === "string" &&
    email.trim().toLowerCase() === process.env.ADMIN_EMAIL.trim().toLowerCase();

  // 4. Re-check the restaurant's status (suspension blocks the account even
  //    while its JWT is still signed and unexpired). A user without a
  //     restaurant yet (mid-signup) skips the check. The configured super
  //     admin is exempt so a suspension of their own restaurant cannot
  //     lock them out of the admin panel.
  // Restaurant row (re-used below for the subscription-expiry check).
  let restaurant: Restaurant | null = null;
  if (!isSuperAdmin) {
    try {
      restaurant = await restaurantRepository.findRestaurantByOwnerId(id);
      if (restaurant && restaurant.status !== "Active") {
        // Fail closed: the admin panel's suspend must take effect immediately,
        // not on the next login.
        throw new AppError(
          "Your account has been suspended by the administrator.",
          403,
        );
      }
    } catch (err) {
      // Distinguish our own suspension AppError from an unexpected DB error.
      if (err instanceof AppError) throw err;
      // DB unavailable or other unexpected failure — fail closed (don't open
      // a suspended session).
      console.error("[authenticate] status check failed:", err);
      throw new AppError("Authentication failed", 500);
    }
  }

  // 5. Subscription-expiry enforcement for paid features.
  //
  // Block expired subscriptions from paid features (menu, orders, tables,
  // staff, reports, dashboard, notifications, restaurant settings). The
  // billing/subscription endpoints stay reachable so the owner can renew,
  // and the configured super admin is never blocked — even if their own
  // restaurant's subscription lapsed.
  //
  // The decision is server-side: we read status + endsAt from the DB and
  // never trust the frontend's subscription status.
  if (restaurant) {
    const isBillingPath =
      req.path === "/api/plans" ||
      req.path === "/plans" ||
      req.path === "/api/subscription" ||
      req.path.startsWith("/api/subscription/") ||
      req.path === "/subscription" ||
      req.path.startsWith("/subscription/") ||
      req.path === "/api/restaurants/me" ||
      req.path === "/restaurants/me";
    const isSuperAdmin =
      typeof process.env.ADMIN_EMAIL === "string" &&
      email.trim().toLowerCase() ===
        process.env.ADMIN_EMAIL.trim().toLowerCase();

    if (!isBillingPath && !isSuperAdmin) {
      const sub = await restaurantRepository.findSubscriptionByRestaurantId(
        restaurant.id,
      );
      if (sub) {
        const now = Date.now();
        const isExpired =
          sub.status === "EXPIRED" ||
          sub.status === "CANCELLED" ||
          (sub.endsAt !== null && sub.endsAt.getTime() < now);
        if (isExpired) {
          throw new AppError(
            "Your subscription has expired. Renew your plan to keep using TableTap.",
            403,
          );
        }
      }
    }
  }

  // 6. Attach to the request for downstream handlers.
  req.user = { id, name, email, role } as unknown as AuthUser;
  req.principal = {
    kind: "owner",
    id,
    email,
    name: typeof name === "string" ? name : undefined,
    // Null only when the owner has no restaurant yet or is the super
    // admin (whose lookup is intentionally skipped above); controller
    // helpers fall back to the owner lookup in that case.
    restaurantId: restaurant?.id ?? null,
  };

  next();
}