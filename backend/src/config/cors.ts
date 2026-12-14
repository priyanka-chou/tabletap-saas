/**
 * Shared CORS origin policy for the Express app and Socket.IO.
 *
 * Fail-closed policy:
 *  - When `CORS_ORIGIN` is set, only those origins (trimmed, non-empty,
 *    never the wildcard `*`) are allowed cross-origin.
 *  - When it is unset outside production, the usual local Vite dev origins
 *    are allowed so frontend development keeps working out of the box.
 *  - When it is unset in production, no cross-origin browser request is
 *    allowed. Same-origin deployments (e.g. nginx proxying `/api` and
 *    `/socket.io` on one origin) do not need CORS headers, and requests
 *    without an `Origin` header (curl, server-to-server) are unaffected.
 *
 * The previous behaviour reflected *any* origin with credentials when
 * `CORS_ORIGIN` was missing, which let any website call the API with the
 * caller's cookies — the opposite of fail-safe for production.
 */

const DEV_DEFAULT_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
];

/** Parse a raw `CORS_ORIGIN` value into a clean allowlist. */
export function parseCorsOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== "*");
}

/** The effective allowlist for the current environment. */
export function getAllowedOrigins(): string[] {
  const configured = parseCorsOrigins(process.env.CORS_ORIGIN);
  if (configured.length > 0) return configured;
  return process.env.NODE_ENV === "production" ? [] : [...DEV_DEFAULT_ORIGINS];
}

/**
 * Whether a browser `Origin` header value may access the API/socket.
 * Requests with no Origin (non-browser clients) are not CORS requests and
 * are allowed through; authorization still applies to them.
 */
export function isOriginAllowed(
  origin: string | null | undefined,
): boolean {
  if (!origin) return true;
  return getAllowedOrigins().includes(origin);
}

/**
 * Origin callback shared by `cors` (Express) and Socket.IO. Denied origins
 * are answered with `false` (no CORS headers emitted) rather than an error,
 * so the request itself is not turned into a 500 — browsers simply block
 * cross-origin reads, and same-origin traffic is unaffected.
 */
export function corsOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  callback(null, isOriginAllowed(origin));
}
