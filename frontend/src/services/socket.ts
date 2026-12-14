import { io, type Socket } from "socket.io-client";
import { getStoredToken } from "../utils/authSession";

/**
 * Shared, singleton Socket.IO client for the TableTap restaurant app.
 *
 * REST is still the source of truth — this module only adds the real-time
 * update layer. Pages call `getSocket()` to (re)use one authenticated
 * connection and register event listeners that are removed on unmount.
 *
 * Authentication: the backend authenticates the socket handshake with the
 * same JWT the REST API uses (Authorization: Bearer, read from the stored
 * session token — the same `getStoredToken()` the axios client uses), and
 * seats the connected user into their restaurant's room. The client never
 * supplies a restaurantId; isolation is enforced server-side by the room.
 *
 * URL: the socket engine is served by the backend at the same host as the
 * API. `VITE_SOCKET_URL` (if set) overrides the origin; otherwise the origin
 * is derived from `VITE_API_URL` (stripping the `/api` suffix), defaulting to
 * http://localhost:3001. No second API client is created.
 */

let socket: Socket | null = null;

/** The origin (no `/api` suffix) the socket engine is served from. */
function socketUrl(): string {
  const override = (import.meta.env.VITE_SOCKET_URL as string | undefined)?.trim();
  if (override) return override;

  const apiBase = (import.meta.env.VITE_API_URL as string | undefined)?.trim()
    ?? "http://localhost:3001/api";
  // Relative API base (the production Docker/nginx deployment bakes
  // VITE_API_URL=/api): the socket engine is proxied at the same origin's
  // root, so use the page origin instead of a bogus "/api" socket URL.
  if (apiBase.startsWith("/")) {
    return typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "/";
  }
  try {
    const url = new URL(apiBase);
    // Strip a trailing /api (or /api/...) path — the socket engine lives at
    // the origin root, not under the /api mount.
    url.pathname = "/";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return apiBase;
  }
}

/**
 * Return the shared Socket.IO connection, creating it on first use.
 *
 * Re-uses the existing stored JWT (Bearer header) and sends cookies
 * (withCredentials) so the httpOnly auth cookie can also be used. Because
 * the backend rejects an unauthenticated handshake with 401, an anonymous
 * or logged-out caller will not connect.
 */
export function getSocket(): Socket {
  if (socket) return socket;

  socket = io(socketUrl(), {
    // Allow the browser to send the auth cookie with the handshake.
    withCredentials: true,
    // Re-read the stored token on EVERY handshake (initial connect and
    // every automatic reconnect) so a replaced/renewed token is used
    // immediately — a token captured once at creation would go stale and
    // make every reconnect fail with the old credential.
    auth: (cb) => cb({ token: getStoredToken() ?? "" }),
    autoConnect: true,
  });

  // A rejected handshake (invalid/expired credentials, suspended or
  // expired account) must not spin an endless reconnect loop against the
  // same bad credentials: stop retrying and drop the singleton so the next
  // getSocket() after re-login starts clean. The REST layer's 401 handling
  // owns clearing the stored token and redirecting to /login.
  socket.on("connect_error", (err) => {
    const message = err instanceof Error ? err.message : String(err);
    if (message.toLowerCase().includes("unauthorized")) {
      const current = socket;
      socket = null;
      current?.disconnect();
    }
  });

  return socket;
}

/**
 * Disconnect and drop the shared connection. Used on logout so the stale
 * socket (and its room membership) does not linger. Pages must not call
 * this while mounted.
 */
export function disconnectSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
