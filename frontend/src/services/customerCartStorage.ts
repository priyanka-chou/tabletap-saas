/**
 * Persistence for the customer cart, in this browser only.
 *
 * The cart lives in CustomerMenu state; without this it was lost whenever
 * the menu remounted (Back navigation from tracking, page refresh). Carts
 * are stored per table QR token (`Record<menuItemId, quantity>`) so items
 * from one table/restaurant never leak into another's menu. Quantities are
 * sanitized on every read (positive integers, capped) and only item IDs +
 * quantities are stored — prices are always re-derived from the fetched
 * menu, and the backend recomputes all totals at order creation, so nothing
 * client-side is trusted for charging.
 *
 * The cart is cleared only after a successful order; a failed placement
 * leaves both React state and storage untouched so the customer can retry.
 * Storage failures (private mode, quota) fail soft to in-memory cart only.
 */

const STORAGE_KEY = "tabletap:customer-cart:v1";
const MAX_QUANTITY_PER_ITEM = 99;

export type StoredCart = Record<string, number>;

function sanitizeCart(value: unknown): StoredCart {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  const cart: StoredCart = {};
  for (const [itemId, quantity] of Object.entries(value as Record<string, unknown>)) {
    if (typeof quantity !== "number" || !Number.isFinite(quantity)) continue;
    const qty = Math.floor(quantity);
    if (qty >= 1) cart[itemId] = Math.min(qty, MAX_QUANTITY_PER_ITEM);
  }
  return cart;
}

function readStore(): Record<string, StoredCart> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const store: Record<string, StoredCart> = {};
    for (const [qrToken, cart] of Object.entries(parsed as Record<string, unknown>)) {
      const clean = sanitizeCart(cart);
      if (Object.keys(clean).length > 0) store[qrToken] = clean;
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: Record<string, StoredCart>): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Private mode / quota / storage disabled: persistence is best-effort.
  }
}

/** The stored cart for one QR token ({} when none/invalid). */
export function loadCart(qrToken: string): StoredCart {
  if (!qrToken) return {};
  return readStore()[qrToken] ?? {};
}

/** Persist the cart for one QR token; an empty cart removes its entry. */
export function saveCart(qrToken: string, cart: StoredCart): void {
  if (!qrToken) return;
  const clean = sanitizeCart(cart);
  const store = readStore();
  if (Object.keys(clean).length > 0) store[qrToken] = clean;
  else delete store[qrToken];
  writeStore(store);
}

/** Remove any stored cart for one QR token (used after successful orders). */
export function clearStoredCart(qrToken: string): void {
  if (!qrToken) return;
  const store = readStore();
  if (qrToken in store) {
    delete store[qrToken];
    writeStore(store);
  }
}
