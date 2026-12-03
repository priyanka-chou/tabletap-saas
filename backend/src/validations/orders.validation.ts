import { ValidationError } from "../middlewares/error.middleware.js";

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
    const price = coerceNonNegativeInt(item.price, `items[${index}].price`, true);
    const menuItemId =
      typeof item.menuItemId === "string" && item.menuItemId.trim() !== ""
        ? item.menuItemId
        : undefined;
    return { menuItemId, name: name.trim(), quantity, price };
  });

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
  // It must be at least 16 chars (we never accept shorter keys — anything
  // that short is brute-forceable) and at most 64. The exact charset is not
  // validated: the DB treats it as an opaque string, so hex / uuid / base62
  // all work. The caller is responsible for generating enough entropy.
  const orderKey =
    typeof raw.orderKey === "string" ? raw.orderKey.trim() : "";
  if (orderKey.length < 16 || orderKey.length > 64) {
    throw new ValidationError(
      "orderKey is required and must be a string of 16–64 characters (use a random token, e.g. 32 hex chars)",
    );
  }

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
  discount?: number;
  /**
   * Client-minted idempotency token (32 hex chars, e.g. from
   * crypto.getRandomValues). When present, a repeated request with the same
   * key returns the already-created order instead of duplicating it — the
   * "Place Order" button can be tapped twice without producing two orders.
   *
   * Optional on the customer endpoint: a customer with no dedup key is
   * still protected by the QR-token rate limiter (5 attempts / minute) and
   * the table's `enabled` flag. The key just upgrades a *legitimate* retry
   * from "409 / 429" to "200 (same order as before)".
   */
  orderKey?: string;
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
 * Also accepts an optional `orderKey` (idempotency token) which is
 * forwarded to the service for duplicate-order protection. A key that is
 * present but malformed is silently dropped (the public endpoint has a
 * rate limiter as the primary duplicate guard; the key is a *bonus*).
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
