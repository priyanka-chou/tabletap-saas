import { ValidationError } from "../middlewares/error.middleware.js";
import { AppError } from "../error/AppError.js";
import { isValidOrderTrackingTokenFormat } from "../utils/orderTrackingToken.js";

/**
 * Validation for the Orders module.
 *
 * The status workflow is:
 *   New → Preparing → Ready → Served → Completed
 * Any of New / Preparing / Ready / Served can also be cancelled.
 * Completed and Cancelled are terminal.
 */

export const ORDER_STATUSES = [
  "New",
  "Preparing",
  "Ready",
  "Served",
  "Completed",
  "Cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Limits enforced on public (customer) order quantities.
 *
 * A per-item cap stops a single line from being absurdly large; a per-order
 * total cap keeps the whole order reasonable. These are applied server-side
 * so they cannot be bypassed by editing the request.
 */
export const PUBLIC_ORDER_MAX_QUANTITY_PER_ITEM = 20;
export const PUBLIC_ORDER_MAX_TOTAL_QUANTITY = 100;

/**
 * Public customers are NOT authorized to apply discounts: there is no
 * server-side coupon/voucher flow. The only permitted client-supplied value
 * is therefore 0. Keeping this as an explicit limit (rather than silently
 * trusting the field) makes the business rule clear and prevents a
 * manipulated request from reducing the order total.
 */
export const PUBLIC_ORDER_MAX_DISCOUNT = 0;

/**
 * Idempotency-key bounds. The key is client-minted, so it must be long
 * enough to be unguessable and bounded so it cannot be used as a storage
 * abuse vector. The charset is intentionally conservative: letters, digits,
 * hyphens and underscores (hex, base64url, UUIDs all fit).
 */
export const ORDER_KEY_MIN_LENGTH = 16;
export const ORDER_KEY_MAX_LENGTH = 64;
const ORDER_KEY_PATTERN = /^[A-Za-z0-9_-]+$/;

function assertOrderKeyFormat(orderKey: string): void {
  if (
    orderKey.length < ORDER_KEY_MIN_LENGTH ||
    orderKey.length > ORDER_KEY_MAX_LENGTH
  ) {
    throw new ValidationError(
      `orderKey must be between ${ORDER_KEY_MIN_LENGTH} and ${ORDER_KEY_MAX_LENGTH} characters (use a random token, e.g. 32 hex chars)`,
    );
  }
  if (!ORDER_KEY_PATTERN.test(orderKey)) {
    throw new ValidationError(
      "orderKey may only contain letters, digits, hyphens and underscores",
    );
  }
}

/** The non-terminal statuses from which a forward transition is valid. */
const FORWARD_CHAIN: OrderStatus[] = [
  "New",
  "Preparing",
  "Ready",
  "Served",
  "Completed",
];

export interface OrderItemInput {
  menuItemId?: string;
  name: string;
  quantity: number;
  price: number;
}

export interface CreateOrderInput {
  tableId?: string | null;
  items: OrderItemInput[];
  taxRate?: number; // 0..1, defaults to restaurant setting or 0
  discount?: number; // absolute amount in rupees, defaults to 0
  paymentMethod?: string;
  notes?: string;
  /**
   * Client-minted idempotency token (32 hex chars, e.g. from
   * crypto.getRandomValues). Required on every POST /orders: a second
   * request carrying the same key returns the already-created order
   * instead of duplicating it. A missing / too-short / malformed key is
   * rejected with a 400 so a client that forgot the key cannot bypass the
   * dedup protection.
   */
  orderKey: string;
}

export interface UpdateOrderStatusInput {
  status: OrderStatus;
  paymentMethod?: string;
  paymentStatus?: string;
}

function coerceNonNegativeInt(raw: unknown, field: string, required: boolean): number {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError(`${field} is required and must be a non-negative integer`);
    }
    throw new ValidationError(`${field} must be a number when provided`);
  }
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    if (raw.trim() === "") {
      throw new ValidationError(`${field} must be a non-negative integer`);
    }
    value = Number(raw);
  } else {
    throw new ValidationError(`${field} must be a number`);
  }
  if (!Number.isInteger(value) || value < 0) {
    throw new ValidationError(`${field} must be a non-negative integer`);
  }
  return value;
}

function coerceNonNegativeNumber(raw: unknown, field: string, required: boolean): number {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError(`${field} is required and must be a non-negative number`);
    }
    throw new ValidationError(`${field} must be a number when provided`);
  }
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    if (raw.trim() === "") {
      throw new ValidationError(`${field} must be a non-negative number`);
    }
    value = Number(raw);
  } else {
    throw new ValidationError(`${field} must be a number`);
  }
  if (Number.isNaN(value) || value < 0) {
    throw new ValidationError(`${field} must be a non-negative number`);
  }
  return value;
}

export function validateCreateOrder(body: unknown): CreateOrderInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;

  // tableId is optional (takeaway / no-table orders).
  let tableId: string | null | undefined;
  if (raw.tableId !== undefined && raw.tableId !== null) {
    if (typeof raw.tableId !== "string" || raw.tableId.trim() === "") {
      throw new ValidationError("tableId must be a non-empty string when provided");
    }
    tableId = raw.tableId;
  }

  // items is required and must be a non-empty array.
  if (!Array.isArray(raw.items) || raw.items.length === 0) {
    throw new ValidationError("items is required and must be a non-empty array");
  }

  const items: OrderItemInput[] = raw.items.map((entry, index) => {
    if (entry === null || typeof entry !== "object") {
      throw new ValidationError(`items[${index}] must be an object`);
    }
    const item = entry as Record<string, unknown>;
    const name = item.name;
    if (typeof name !== "string" || name.trim() === "") {
      throw new ValidationError(`items[${index}].name is required and must be a non-empty string`);
    }
    const quantity = coerceNonNegativeInt(item.quantity, `items[${index}].quantity`, true);
    if (quantity === 0) {
      throw new ValidationError(`items[${index}].quantity must be >= 1`);
    }
    // Same server-side quantity caps as the public customer path: an
    // unbounded quantity (e.g. 999999) can overflow the integer totals
    // and produce nonsense orders even from an authenticated client.
    if (quantity > PUBLIC_ORDER_MAX_QUANTITY_PER_ITEM) {
      throw new ValidationError(
        `items[${index}].quantity must be at most ${PUBLIC_ORDER_MAX_QUANTITY_PER_ITEM}`,
      );
    }
    const price = coerceNonNegativeInt(item.price, `items[${index}].price`, true);
    const menuItemId =
      typeof item.menuItemId === "string" && item.menuItemId.trim() !== ""
        ? item.menuItemId
        : undefined;
    return { menuItemId, name: name.trim(), quantity, price };
  });

  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  if (totalQuantity > PUBLIC_ORDER_MAX_TOTAL_QUANTITY) {
    throw new ValidationError(
      `Total order quantity must be at most ${PUBLIC_ORDER_MAX_TOTAL_QUANTITY}`,
    );
  }

  const taxRate =
    raw.taxRate !== undefined ? coerceNonNegativeNumber(raw.taxRate, "taxRate", false) : undefined;
  if (taxRate !== undefined && taxRate > 1) {
    throw new ValidationError("taxRate must be between 0 and 1 (e.g. 0.18 for 18%)");
  }
  const discount =
    raw.discount !== undefined ? coerceNonNegativeInt(raw.discount, "discount", false) : 0;
  const paymentMethod =
    typeof raw.paymentMethod === "string" && raw.paymentMethod.trim() !== ""
      ? raw.paymentMethod.trim()
      : undefined;
  const notes =
    typeof raw.notes === "string" && raw.notes.trim() !== "" ? raw.notes.trim() : undefined;

  // orderKey: a non-empty token that the client mints once per logical order
  // (e.g. crypto.getRandomValues(new Uint8Array(16)).map(b => b.toString(16).padStart(2,"0")).join("")).
  // It must be 16–64 characters (we never accept shorter keys — anything
  // that short is brute-forceable) and use only letters, digits, hyphens
  // and underscores. The caller is responsible for generating enough
  // entropy.
  const orderKey =
    typeof raw.orderKey === "string" ? raw.orderKey.trim() : "";
  if (orderKey === "") {
    throw new ValidationError(
      "orderKey is required and must be a string of 16–64 characters (use a random token, e.g. 32 hex chars)",
    );
  }
  assertOrderKeyFormat(orderKey);

  return {
    tableId,
    items,
    taxRate,
    discount,
    paymentMethod,
    notes,
    orderKey,
  };
}

export function validateUpdateOrderStatus(body: unknown): UpdateOrderStatusInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  if (typeof raw.status !== "string" || !(ORDER_STATUSES as readonly string[]).includes(raw.status)) {
    throw new ValidationError("status is required and must be one of: " + ORDER_STATUSES.join(", "));
  }
  const paymentMethod =
    typeof raw.paymentMethod === "string" && raw.paymentMethod.trim() !== ""
      ? raw.paymentMethod.trim()
      : undefined;
  const paymentStatus =
    typeof raw.paymentStatus === "string" && raw.paymentStatus.trim() !== ""
      ? raw.paymentStatus.trim()
      : undefined;
  return { status: raw.status as OrderStatus, paymentMethod, paymentStatus };
}

/**
 * Check that transitioning from `from` to `to` is legal in the workflow.
 * Legal moves:
 *   - a single forward step in the New → Preparing → Ready → Served →
 *     Completed chain (fromIdx + 1 === toIdx). Multi-step jumps are
 *     rejected so the operator walks the order through every kitchen
 *     stage (the KDS board reflects real preparation work, not a one-click
 *     "complete everything" shortcut).
 *   - from any non-terminal state to Cancelled.
 *   - no transitions out of Completed or Cancelled (terminal).
 */
export function assertValidTransition(from: OrderStatus, to: OrderStatus): void {
  if (from === to) return; // no-op is always fine
  if (from === "Completed" || from === "Cancelled") {
    throw new ValidationError(`Order is already ${from.toLowerCase()} and cannot be changed`);
  }
  if (to === "Cancelled") return; // cancellation is always allowed from any non-terminal
  const fromIdx = FORWARD_CHAIN.indexOf(from);
  const toIdx = FORWARD_CHAIN.indexOf(to);
  if (fromIdx === -1 || toIdx === -1) {
    throw new ValidationError("Invalid status transition");
  }
  if (toIdx !== fromIdx + 1) {
    throw new ValidationError(
      "Cannot skip a status step: move the order forward one stage at a time",
    );
  }
}

// ─── Public (customer) order items ────────────────────────────────────────

/**
 * A public order line as supplied by the customer. Only the menu item id and
 * a quantity are trusted from the client — name, price, and ownership are
 * resolved from the database at order time.
 */
export interface PublicOrderItemInput {
  menuItemId: string;
  quantity: number;
}

/**
 * A public (customer) order create payload.
 */
export interface PublicCreateOrderInput {
  items: PublicOrderItemInput[];
  /**
   * Client-minted idempotency token (16–64 chars, e.g. 32 hex chars). When
   * present, a repeated request with the same key returns the already-created
   * order instead of duplicating it — the "Place Order" button can be tapped
   * twice without producing two orders.
   *
   * Optional on the customer endpoint: a customer with no dedup key is
   * still protected by the QR-token rate limiter (5 attempts / minute) and
   * the table's `enabled` flag. The key just upgrades a *legitimate* retry
   * from "409 / 429" to "201 (same order as before)".
   */
  orderKey?: string;
}

/**
 * Validate the optional `orderKey` of a public (customer) order.
 *
 * A missing key is allowed (the service mints a server-side key). A present
 * key must be a 16–64 character token using only letters, digits, hyphens
 * and underscores. Enforcing this server-side stops a client from using a
 * short/guessable key to probe or collide with another order.
 *
 * Throws a ValidationError (400) when the field is present but malformed.
 */
export function validatePublicOrderKey(
  rawOrderKey: unknown,
): string | undefined {
  if (rawOrderKey === undefined || rawOrderKey === null) {
    return undefined;
  }
  if (typeof rawOrderKey !== "string") {
    throw new ValidationError("orderKey must be a string when provided");
  }
  const orderKey = rawOrderKey.trim();
  if (orderKey === "") {
    throw new ValidationError("orderKey must not be empty when provided");
  }
  assertOrderKeyFormat(orderKey);
  return orderKey;
}

/**
 * Validate a client-supplied discount on a public (customer) order.
 *
 * Public customers are not authorized to apply discounts because there is
 * no server-side coupon/voucher flow. The only permitted value is 0; any
 * other value is rejected so a manipulated request can never reduce (or
 * zero out) the order total. The service also persists 0 as defence in
 * depth, so even a caller that bypasses this validator cannot inject a
 * discount.
 *
 * Throws a ValidationError (400) for a non-finite, negative, fractional or
 * non-zero discount.
 */
export function validatePublicOrderDiscount(rawDiscount: unknown): number {
  if (rawDiscount === undefined || rawDiscount === null) {
    return 0;
  }
  if (typeof rawDiscount !== "number" || !Number.isFinite(rawDiscount)) {
    throw new ValidationError("discount must be a finite number");
  }
  if (!Number.isInteger(rawDiscount) || rawDiscount < 0) {
    throw new ValidationError("discount must be a non-negative integer");
  }
  if (rawDiscount > PUBLIC_ORDER_MAX_DISCOUNT) {
    throw new ValidationError(
      "Discounts are not available for customer orders",
    );
  }
  return 0;
}

/**
 * The public response for any invalid, malformed, or unknown tracking token.
 * A single generic message/status prevents an attacker from learning whether
 * a token ever existed.
 */
export const ORDER_TRACKING_NOT_FOUND_MESSAGE =
  "Order tracking link is invalid or has expired";

/**
 * Validate the raw customer-supplied tracking token before any database
 * lookup. The token is a 43-character base64url string (32 random bytes).
 *
 * Malformed input deliberately throws a 404 (not a 400): to the customer,
 * a malformed link and an unknown link are the same failure, and using one
 * response for both avoids a token-enumeration oracle.
 *
 * Throws AppError(404) on any malformed value.
 */
export function validatePublicOrderTrackingToken(rawToken: unknown): string {
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!isValidOrderTrackingTokenFormat(token)) {
    throw new AppError(ORDER_TRACKING_NOT_FOUND_MESSAGE, 404);
  }
  return token;
}

/**
 * Validate the `items` payload of a public (customer) order.
 *
 * Enforces, server-side:
 *   - items is a non-empty array of objects
 *   - each line has a non-empty string menuItemId
 *   - quantity is an integer >= 1 and <= PUBLIC_ORDER_MAX_QUANTITY_PER_ITEM
 *   - the total quantity across all lines is <= PUBLIC_ORDER_MAX_TOTAL_QUANTITY
 *
 * The optional idempotency key and discount are validated separately by
 * `validatePublicOrderKey` and `validatePublicOrderDiscount`.
 *
 * Throws a ValidationError (400) on any items violation.
 */
export function validatePublicOrderItems(
  rawItems: unknown,
): PublicOrderItemInput[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ValidationError(
      "items is required and must be a non-empty array",
    );
  }

  const items: PublicOrderItemInput[] = rawItems.map((entry, index) => {
    if (entry === null || typeof entry !== "object") {
      throw new ValidationError(`items[${index}] must be an object`);
    }
    const item = entry as Record<string, unknown>;

    const menuItemId = item.menuItemId;
    if (typeof menuItemId !== "string" || menuItemId.trim() === "") {
      throw new ValidationError(
        `items[${index}].menuItemId is required and must be a non-empty string`,
      );
    }

    const quantity = coerceNonNegativeInt(
      item.quantity,
      `items[${index}].quantity`,
      true,
    );
    if (quantity < 1) {
      throw new ValidationError(`items[${index}].quantity must be >= 1`);
    }
    if (quantity > PUBLIC_ORDER_MAX_QUANTITY_PER_ITEM) {
      throw new ValidationError(
        `items[${index}].quantity must be at most ${PUBLIC_ORDER_MAX_QUANTITY_PER_ITEM}`,
      );
    }

    return { menuItemId: menuItemId.trim(), quantity };
  });

  const totalQuantity = items.reduce(
    (sum, item) => sum + item.quantity,
    0,
  );
  if (totalQuantity > PUBLIC_ORDER_MAX_TOTAL_QUANTITY) {
    throw new ValidationError(
      `Total order quantity must be at most ${PUBLIC_ORDER_MAX_TOTAL_QUANTITY}`,
    );
  }

  return items;
}
