/**
 * Persistence for customer order-tracking links, in this browser only.
 *
 * The backend returns a high-entropy tracking token exactly once, at public
 * order creation; only its hash is stored server-side. The tracking page
 * itself is URL-driven (`/customer/order/:token`) and refresh-safe, but the
 * menu previously kept the token only in React state — pressing Back from
 * tracking (or refreshing the menu) remounted the page, lost that state, and
 * left the customer with no way back to their order.
 *
 * This module stores, per table QR token, the orders placed from that QR:
 * several orders coexist (a second order never overwrites the first), and a
 * legitimate idempotent retry — which rotates the token for the *same*
 * order number — replaces that order's stale token instead of duplicating
 * the record. Records are validated against the backend token format
 * (43-char base64url, see backend `orderTrackingToken.ts`) on every read, so
 * malformed or hand-edited entries are dropped and never rendered as links.
 * Storage failures (private mode, quota) fail soft: tracking still works
 * in-session via React state, just without persistence.
 */

export interface StoredCustomerOrderTrack {
  /** Bearer capability for exactly one order (43-char base64url). */
  trackingToken: string;
  /** Human-readable per-restaurant order number shown in the UI. */
  number: number;
  tableNumber: number | null;
  /** Epoch ms when the order was placed (from the creating device). */
  placedAt: number;
}

const STORAGE_KEY = "tabletap:customer-order-tracking:v1";
/** Keep the most recent records per QR token bounded. */
const MAX_ORDERS_PER_QR = 10;

const TRACKING_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isValidTrackingTokenFormat(value: unknown): value is string {
  return typeof value === "string" && TRACKING_TOKEN_PATTERN.test(value);
}

type StoreShape = Record<string, StoredCustomerOrderTrack[]>;

function sanitizeEntry(value: unknown): StoredCustomerOrderTrack | null {
  if (value === null || typeof value !== "object") return null;
  const e = value as Record<string, unknown>;
  if (!isValidTrackingTokenFormat(e.trackingToken)) return null;
  if (typeof e.number !== "number" || !Number.isFinite(e.number) || e.number <= 0) return null;
  return {
    trackingToken: e.trackingToken,
    number: e.number,
    tableNumber:
      e.tableNumber === null || (typeof e.tableNumber === "number" && Number.isFinite(e.tableNumber))
        ? (e.tableNumber as number | null)
        : null,
    placedAt: typeof e.placedAt === "number" && Number.isFinite(e.placedAt) ? e.placedAt : 0,
  };
}

function readStore(): StoreShape {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const store: StoreShape = {};
    for (const [qrToken, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const clean = list
        .map(sanitizeEntry)
        .filter((e): e is StoredCustomerOrderTrack => e !== null);
      if (clean.length > 0) store[qrToken] = clean;
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: StoreShape): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Private mode / quota / storage disabled: persistence is best-effort.
  }
}

/**
 * Record a successfully placed order under its table QR token. Re-recording
 * the same order number (idempotent retry with a rotated token) replaces
 * the stale token; other orders under the same or different QR tokens are
 * preserved. Returns the sanitized record, or null if the entry is invalid.
 */
export function recordCustomerOrder(
  qrToken: string,
  entry: StoredCustomerOrderTrack,
): StoredCustomerOrderTrack | null {
  const clean = sanitizeEntry(entry);
  if (!qrToken || !clean) return null;
  const store = readStore();
  const existing = (store[qrToken] ?? []).filter(
    (e) => e.number !== clean.number && e.trackingToken !== clean.trackingToken,
  );
  store[qrToken] = [...existing, clean].slice(-MAX_ORDERS_PER_QR);
  writeStore(store);
  return clean;
}

/** All stored orders for one QR token, oldest first. */
export function listCustomerOrders(qrToken: string): StoredCustomerOrderTrack[] {
  if (!qrToken) return [];
  return readStore()[qrToken] ?? [];
}

/** The most recently placed stored order for a QR token, if any. */
export function getLatestCustomerOrder(qrToken: string): StoredCustomerOrderTrack | null {
  const list = listCustomerOrders(qrToken);
  return list.length > 0 ? list[list.length - 1] : null;
}

/**
 * Remove a single stored record by its tracking token (all QR buckets).
 * Used when the backend definitively rejects that token (rotated/unknown),
 * so the menu stops linking to a dead tracking page — other orders' records
 * are untouched.
 */
export function removeCustomerOrderByToken(trackingToken: string): void {
  if (!isValidTrackingTokenFormat(trackingToken)) return;
  const store = readStore();
  let changed = false;
  for (const qrToken of Object.keys(store)) {
    const filtered = store[qrToken].filter((e) => e.trackingToken !== trackingToken);
    if (filtered.length !== store[qrToken].length) changed = true;
    if (filtered.length > 0) store[qrToken] = filtered;
    else delete store[qrToken];
  }
  if (changed) writeStore(store);
}
