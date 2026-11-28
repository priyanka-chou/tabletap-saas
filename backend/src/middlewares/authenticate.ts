// import type { NextFunction, Request, Response } from "express";
// import jwt from "jsonwebtoken";

// import { AppError } from "../error/AppError.js";
// import type { AuthUser } from "../types/auth-user.js";

// /**
//  * authenticate — JWT verification middleware.
//  *
//  * Verifies the JWT carried in the httpOnly `token` cookie (set at login)
//  * against the same JWT_SECRET used by generateToken, and attaches the
//  * decoded claims to `req.user`.
//  *
//  * The frontend sends the cookie automatically (credentials: "include"),
//  * so no Authorization header is required. All failures are thrown as
//  * `AppError` with status 401 so the global error middleware produces a
//  * consistent `{ success: false, message }` response.
//  *
//  * No database query is performed here — the JWT payload is sufficient for
//  * route protection. Downstream handlers that need a live DB record can
//  * call a repository themselves.
//  */
// export function authenticate(
//   req: Request,
//   _res: Response,
//   next: NextFunction,
// ): void {
// console.log("ME CALL → Authorization header:", req.headers.authorization ? "present" : "NONE");
  
//   // 1. Extract the JWT from the httpOnly cookie.
//   const cookies = (req as { cookies?: Record<string, unknown> }).cookies;
//   const token = cookies?.token as string | undefined;
//   if (!token) {
//     throw new AppError("Authentication required", 401);
//   }

//   // 2. Verify the signature and expiry using the same secret as generateToken.
//   const secret = process.env.JWT_SECRET;
//   if (!secret) {
//     // Server misconfiguration — 500, not a client error.
//     throw new AppError(
//       "JWT_SECRET is not configured. Add it to your environment variables.",
//       500,
//     );
//   }

//   let decoded: string | jwt.JwtPayload;
//   try {
//     decoded = jwt.verify(token, secret);
//   } catch (err) {
//     if (err instanceof jwt.TokenExpiredError) {
//       throw new AppError("Token has expired", 401);
//     }
//     if (err instanceof jwt.JsonWebTokenError) {
//       throw new AppError("Invalid authentication token", 401);
//     }
//     // Any other verification failure (bad signature, wrong algorithm, etc.)
//     throw new AppError("Invalid authentication token", 401);
//   }

//   // jwt.verify returns a string only for "none" algorithm tokens;
//   // jsonwebtoken's default configuration never produces that shape, so
//   // after the instanceof check above `decoded` is guaranteed to be a
//   // JwtPayload object.
//   const claims = decoded as jwt.JwtPayload;

//   // 3. Extract and validate the expected claims.
//   const id = claims.id;
//   const name = claims.name;
//   const email = claims.email;
//   const role = claims.role;

//   if (typeof id !== "string" || typeof email !== "string") {
//     throw new AppError("Malformed token payload", 401);
//   }

//   // 4. Attach to the request for downstream handlers.
//   req.user = { id, name, email, role } as unknown as AuthUser;

//   next();
// }


import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

import { AppError } from "../error/AppError.js";
import type { AuthUser } from "../types/auth-user.js";

/**
 * Read the JWT from the request.
 *
 * 1. `Authorization: Bearer <token>` header — what the frontend's axios
 *    client sends (the token is stored via storeToken() after login).
 * 2. The httpOnly `token` cookie (set at login) as a fallback.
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
 * No database query is performed here — the JWT payload is sufficient for
 * route protection. Downstream handlers that need a live DB record can
 * call a repository themselves.
 */
export function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  // 1. Extract the JWT (Authorization header first, then cookie).
  const token = extractToken(req);
  console.log(
    "[AUTH DEBUG] token:",
    token ? `present, ${token.split(".").length} parts, starts "${token.slice(0, 6)}"` : "MISSING",
  );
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
    decoded = jwt.verify(token, secret);
  } catch (err) {
    console.log("[AUTH DEBUG] jwt.verify failed:", err instanceof Error ? err.message : err);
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
    console.log("[AUTH DEBUG] bad claims:", { idType: typeof id, emailType: typeof email });
    throw new AppError("Malformed token payload", 401);
  }

  // 4. Attach to the request for downstream handlers.
  req.user = { id, name, email, role } as unknown as AuthUser;

  next();
}