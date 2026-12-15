import { Server, type Socket } from "socket.io";
import type http from "node:http";
import jwt from "jsonwebtoken";

import { restaurantRepository } from "./repositories/restaurant.repository.js";
import { authRepository } from "./repositories/auth.repository.js";
import { staffRepository } from "./repositories/staff.repository.js";
import { mapStaffRole } from "./types/auth-user.js";
import { corsOrigin } from "./config/cors.js";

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
  /**
   * Session-revocation version claim (`tv`, Phase 16). Absent on tokens
   * issued before revocation existed — the handshake treats a missing
   * claim as version 1 (same backward-compatible bridge as REST).
   */
  tv?: number;
  /** Explicit principal kind (Phase 17): "staff" selects the staff branch. */
  kind?: string;
  /** Canonical staff role key (Phase 17), present on staff tokens only. */
  staffRole?: string;
}

/**
 * Read the JWT from a socket handshake request. Priority: the Socket.IO
 * `auth` payload token (the web client re-reads the stored token on EVERY
 * connect/reconnect via an auth callback, so it is never stale), then the
 * `Authorization: Bearer <token>` header, then the httpOnly `token` cookie
 * (set at login). Mirrors the REST `extractToken` fallbacks.
 */
function extractSocketToken(
  req: {
    headers: { authorization?: string; cookie?: string };
  },
  authToken?: unknown,
): string | undefined {
  if (typeof authToken === "string" && authToken.trim()) {
    return authToken.trim();
  }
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
    // Pin the algorithm: TableTap only ever issues HS256 tokens, so any
    // token presenting another alg (including "none") is rejected here
    // rather than negotiating down.
    decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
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
    tv: typeof claims.tv === "number" ? claims.tv : undefined,
    kind: typeof claims.kind === "string" ? claims.kind : undefined,
    staffRole:
      typeof claims.staffRole === "string" ? claims.staffRole : undefined,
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
  // Same fail-closed allowlist as the Express app (config/cors.ts). The
  // previous fallback allowed any origin with credentials when
  // CORS_ORIGIN was unset.
  const corsOptions = { origin: corsOrigin, credentials: true };

  // Connection-state recovery stays OFF: a recovered session would restore
  // the PREVIOUS socket's room membership instead of seating from the new
  // handshake's verified claims — after a token rotation that would keep
  // the client in the old tenant's room (wrong-tenant event leak). Every
  // reconnect must re-run handshake auth + room seating; clients recover
  // missed updates via REST refetch on connect (e.g. KitchenPage).
  io = new Server(httpServer, {
    cors: corsOptions,
    // A zero disconnection window means no session is ever recovered:
    // every reconnect is a fresh handshake (auth + seating re-evaluated).
    connectionStateRecovery: { maxDisconnectionDuration: 0 },
  });

  // Authenticate the handshake. A failure rejects the connection (401) so
  // unauthenticated or invalid tokens never open a socket.
  io.use(async (socket, next) => {
    try {
      const claims = verifySocketToken(
        extractSocketToken(socket.request, socket.handshake.auth?.token),
      );
      if (!claims) {
        return next(new Error("unauthorized"));
      }
      // Staff principal branch (Phase 17): selected only by the explicit
      // `kind: "staff"` claim. Identity, status, tokenVersion and tenancy
      // all come from the Staff DB row; suspension/expiry gates mirror
      // REST `authenticate` exactly. No super-admin exemption for staff.
      if (claims.kind === "staff") {
        const staff = await staffRepository.findStaffById(claims.id);
        if (!staff || staff.status !== "Active") {
          return next(new Error("unauthorized"));
        }
        if ((claims.tv ?? 1) !== staff.tokenVersion) {
          return next(new Error("unauthorized"));
        }
        const staffRestaurant = await restaurantRepository.findRestaurantById(
          staff.restaurantId,
        );
        if (!staffRestaurant || staffRestaurant.status !== "Active") {
          return next(new Error("unauthorized"));
        }
        const staffSub =
          await restaurantRepository.findSubscriptionByRestaurantId(
            staff.restaurantId,
          );
        if (staffSub) {
          const staffExpired =
            staffSub.status === "EXPIRED" ||
            staffSub.status === "CANCELLED" ||
            (staffSub.endsAt !== null &&
              staffSub.endsAt.getTime() < Date.now());
          if (staffExpired) {
            return next(new Error("unauthorized"));
          }
        }
        (socket.data as { user?: SocketIOUser }).user = {
          id: staff.id,
          email: staff.email,
          role: "STAFF",
          name: staff.name,
          kind: "staff",
          staffRole: mapStaffRole(staff.role),
          restaurantId: staff.restaurantId,
        };
        next();
        return;
      }
      // Session-revocation check (Phase 16), mirroring REST `authenticate`:
      // the token's `tv` claim must match users.tokenVersion (missing
      // claim = version 1, the documented backward-compatible bridge),
      // and the user row must still exist. Logout/password-reset bumps
      // therefore reject new handshakes immediately.
      const dbUser = await authRepository.findUserById(claims.id);
      if (!dbUser) {
        return next(new Error("unauthorized"));
      }
      const claimVersion = claims.tv ?? 1;
      if (claimVersion !== dbUser.tokenVersion) {
        return next(new Error("unauthorized"));
      }
      // Resolve the restaurant from ownership, server-side.
      const restaurant = await restaurantRepository.findRestaurantByOwnerId(
        claims.id,
      );

      // Mirror REST `authenticate`: the configured super admin (identified
      // by the ADMIN_EMAIL env var) is exempt from the suspension/expiry
      // gates so they can never be locked out of the panel. Ordinary owners
      // are gated identically on both transports — a suspended restaurant
      // or an expired subscription must not receive live order events
      // through a socket while REST correctly blocks the same user.
      const isSuperAdmin =
        typeof process.env.ADMIN_EMAIL === "string" &&
        claims.email.trim().toLowerCase() ===
          process.env.ADMIN_EMAIL.trim().toLowerCase();

      if (restaurant && !isSuperAdmin) {
        if (restaurant.status !== "Active") {
          return next(new Error("unauthorized"));
        }
        const sub =
          await restaurantRepository.findSubscriptionByRestaurantId(
            restaurant.id,
          );
        if (sub) {
          const now = Date.now();
          const isExpired =
            sub.status === "EXPIRED" ||
            sub.status === "CANCELLED" ||
            (sub.endsAt !== null && sub.endsAt.getTime() < now);
          if (isExpired) {
            return next(new Error("unauthorized"));
          }
        }
      }

      if (restaurant) {
        (socket.data as { user?: SocketIOUser }).user = {
          ...claims,
          kind: "owner",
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

/**
 * Immediately disconnect every live socket belonging to a user (Phase 16
 * session revocation). Called after password reset and on logout, when
 * the user's tokenVersion has been bumped: without this sweep an
 * already-established connection would keep receiving events until it
 * happened to reconnect. Sockets are matched on the server-verified
 * `socket.data.user.id` attached at handshake — never on client input.
 * No-op before the server is initialized (e.g. in unit tests).
 */
export function disconnectUserSockets(userId: string): void {
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    const user = (socket.data as { user?: { id?: string } }).user;
    if (user?.id === userId) {
      socket.disconnect(true);
    }
  }
}
