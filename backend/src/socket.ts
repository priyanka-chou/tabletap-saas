import { Server, type Socket } from "socket.io";
import type http from "node:http";
import jwt from "jsonwebtoken";

import { restaurantRepository } from "./repositories/restaurant.repository.js";

/**
 * Socket.IO layer for TableTap.
 *
 * This module only builds the *infrastructure*: a Socket.IO server that
 * authenticates every connection with the same JWT the REST API uses and
 * seats each authenticated user into a per-restaurant room. It does NOT
 * emit any order events yet — that is a later milestone.
 *
 * Security model:
 *   - The socket's JWT is verified with the same secret and claim checks the
 *     REST `authenticate` middleware uses, so a valid REST token is a valid
 *     socket token.
 *   - The restaurant is resolved **server-side** from the authenticated
 *     user's ownership. The client is never trusted with a restaurantId; it
 *     cannot join or be addressed as any room other than the one its user
 *     actually owns. This keeps multiple restaurants fully isolated.
 */

// ─── Room naming ──────────────────────────────────────────────────────────

/** Build the Socket.IO room a restaurant's users join. */
export function restaurantRoom(restaurantId: string): string {
  return `restaurant:${restaurantId}`;
}

// ─── JWT verification ─────────────────────────────────────────────────────

/** The claims we require on a verified TableTap token. */
export interface VerifiedClaims {
  id: string;
  email: string;
  role: unknown;
  name?: string;
}

/**
 * Read the JWT from a socket handshake request. Mirrors the REST `extractToken`:
 * `Authorization: Bearer <token>` header first, then the httpOnly `token`
 * cookie (set at login).
 */
function extractSocketToken(req: {
  headers: { authorization?: string; cookie?: string };
}): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    const bearer = header.slice(7).trim();
    if (bearer) return bearer;
  }

  const cookie = req.headers.cookie;
  if (typeof cookie === "string" && cookie.length > 0) {
    const m = cookie.match(/(?:^|;\s*)token=([^;]*)/);
    const cookieToken = m ? decodeURIComponent(m[1]).trim() : "";
    if (cookieToken) return cookieToken;
  }
  return undefined;
}

/**
 * Verify a TableTap JWT and return its claims, or null if it is missing,
 * invalid, expired, or misconfigured.
 *
 * Uses the same `JWT_SECRET` and the same claim validation the REST
 * middleware uses, so the two paths stay in lockstep.
 */
export function verifySocketToken(
  token: string | undefined,
): VerifiedClaims | null {
  if (!token) return null;

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    // Server misconfiguration — there is nothing to verify against.
    return null;
  }

  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, secret);
  } catch {
    // Expired, bad signature, or malformed → not authenticated.
    return null;
  }

  if (typeof decoded === "string") {
    // "none" algorithm tokens — never produced by generateToken.
    return null;
  }

  const claims = decoded as jwt.JwtPayload;
  const id = claims.id;
  const email = claims.email;
  if (typeof id !== "string" || typeof email !== "string") {
    return null;
  }
  return {
    id,
    email,
    role: claims.role,
    name: typeof claims.name === "string" ? claims.name : undefined,
  };
}

// ─── Socket.IO server ─────────────────────────────────────────────────────

/** The authenticated user + resolved restaurant, attached to each socket. */
export type SocketIOUser = VerifiedClaims & { restaurantId: string };

/** The active Socket.IO server, set by `initSocketIO`. Null until init. */
let io: Server | null = null;

/**
 * Initialize Socket.IO on the HTTP server that also serves the Express app.
 *
 * The `verify` hook authenticates the handshake (JWT → owner → restaurant)
 * and rejects unauthenticated connections with a 401. A successful
 * connection is seated into its owner's `restaurant:<id>` room, derived
 * entirely from the verified token — never from client input.
 *
 * CORS mirrors the Express app (same `CORS_ORIGIN` whitelist) with
 * `credentials: true` so the browser may send the auth cookie.
 *
 * @param httpServer  The `http.Server` that also serves the Express app.
 * @returns the configured Socket.IO `Server`.
 */
export function initSocketIO(httpServer: http.Server): Server {
  const corsOrigin = (process.env.CORS_ORIGIN ?? "")
    .split(",")
    .filter(Boolean);
  const corsOptions =
    corsOrigin.length > 0
      ? { origin: corsOrigin, credentials: true }
      : { credentials: true };

  io = new Server(httpServer, { cors: corsOptions });

  // Authenticate the handshake. A failure rejects the connection (401) so
  // unauthenticated or invalid tokens never open a socket.
  io.use(async (socket, next) => {
    try {
      const claims = verifySocketToken(extractSocketToken(socket.request));
      if (!claims) {
        return next(new Error("unauthorized"));
      }
      // Resolve the restaurant from ownership, server-side.
      const restaurant = await restaurantRepository.findRestaurantByOwnerId(
        claims.id,
      );
      if (restaurant) {
        (socket.data as { user?: SocketIOUser }).user = {
          ...claims,
          restaurantId: restaurant.id,
        };
      }
      // If the user has no restaurant yet (mid-signup) they may still
      // connect, but they are not seated into a room.
      next();
    } catch (err) {
      // DB / unexpected error → fail closed rather than open an anonymous
      // socket.
      console.error("[socket] auth handshake error:", err);
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket: Socket) => {
    const user = socket.data.user as SocketIOUser | undefined;
    if (user?.restaurantId) {
      // Seat the user in their own restaurant's room only. The client
      // cannot influence this; it is derived from the verified token.
      socket.join(restaurantRoom(user.restaurantId));
    }
  });

  return io;
}

/**
 * Emit an order event to a single restaurant's room only.
 *
 * @param restaurantId  The owning restaurant (never client-supplied).
 * @param event         The event name, e.g. "order:new" or "order:status".
 * @param payload       JSON-serializable event data.
 */
export function emitOrderEvent(
  restaurantId: string,
  event: string,
  payload: unknown,
): void {
  if (!io) return; // Server not initialized yet — nothing to emit to.
  io.to(restaurantRoom(restaurantId)).emit(event, payload);
}
