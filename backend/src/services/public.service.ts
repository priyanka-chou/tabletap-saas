import { prisma } from "../config/prisma.js";
import { emitOrderEvent } from "../socket.js";
import { createNotification } from "./notification.service.js";
import type {
  MenuItem,
  Order,
  OrderItem,
  Restaurant,
  Table,
} from "../generated/prisma/client.js";
import { AppError } from "../error/AppError.js";
import { randomUUID } from "node:crypto";
import {
  generateOrderTrackingToken,
  hashOrderTrackingToken,
  isValidOrderTrackingTokenFormat,
} from "../utils/orderTrackingToken.js";
import { ORDER_TRACKING_NOT_FOUND_MESSAGE } from "../validations/orders.validation.js";
import { computeTax, resolveOrderTaxRate, resolveTaxRate } from "../utils/tax.js";
import {
  closedMessage,
  getClosingTime,
  getNextOpeningTime,
  getTodayHours,
  isOpenAt,
  normalizeOperatingHours,
  type DaySchedule,
  type NormalizedOperatingHours,
} from "./operatingHours.service.js";
/**
 * Public menu service — unauthenticated, used by the customer-facing
 * /customer/menu surface. The restaurant is identified by slug so a
 * customer can scan a QR code that points at a public URL like
 * /customer/menu?slug=the-food-corner&table=12.
 *
 * Only **available** menu items are returned. The restaurant's logo,
 * name, address, and settings are included so the customer UI can render
 * a branded header and apply the restaurant's tax rate.
 */

export interface PublicMenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  category: string;
  /** Authoritative category id (Phase 19); null for pre-migration rows. */
  categoryId: string | null;
}

export interface PublicRestaurantInfo {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  phone: string | null;
  /** Free-text description (Phase 20); null when not set. */
  description: string | null;
  logoUrl: string | null;
  settings: Record<string, unknown> | null;
  /** Normalized weekly schedule (Phase 18); null = always open. */
  operatingHours: NormalizedOperatingHours | null;
  /** Server-evaluated open state at response time (restaurant-local). */
  isOpenNow: boolean;
  /** Today's schedule entry in the restaurant timezone; null if always-open. */
  todayHours: DaySchedule | null;
  /** ISO instant of the next opening when closed; null when open/always-open. */
  nextOpeningTime: string | null;
  /** ISO instant the current session closes; null when closed/always-open. */
  closesAt: string | null;
}

/** Active category in configured order (Phase 19, additive). */
export interface PublicMenuCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export interface PublicMenuResponse {
  restaurant: PublicRestaurantInfo;
  /** Active categories in configured order (Phase 19, additive). */
  categories: PublicMenuCategory[];
  items: PublicMenuItem[];
}

/**
 * Customer-facing availability gate for a restaurant.
 *
 * Mirrors the authenticated gates in `middlewares/authenticate.ts` (and the
 * Socket.IO handshake in `socket.ts`) on the public, unauthenticated
 * surface: a suspended restaurant, or one whose subscription is EXPIRED /
 * CANCELLED / past its `endsAt`, must not be browsable by customers and
 * must not accept public orders. Without this check a suspended/expired
 * restaurant remained fully orderable by anyone holding (or guessing) a
 * table QR token, even though its owner was locked out of every panel.
 *
 * Rules, deliberately identical to `authenticate`:
 *  - `status !== "Active"` → blocked.
 *  - Subscription row present and (EXPIRED | CANCELLED | endsAt < now) →
 *    blocked. TRIALING/ACTIVE within their window are allowed, and a
 *    restaurant with no subscription row at all is allowed (same as the
 *    authenticated path, which only blocks when a subscription exists).
 *  - The configured super admin's own restaurant (`ADMIN_EMAIL` owner) is
 *    exempt, exactly as in `authenticate`/`socket.ts`, so the operator is
 *    never locked out of their own restaurant by this gate.
 *
 * The error is a single generic 403 for both cases: unauthenticated
 * callers cannot distinguish "suspended" from "expired", and neither
 * state is leaked beyond "not currently accepting orders".
 */
async function assertRestaurantAcceptingPublic(
  restaurant: Restaurant,
): Promise<void> {
  const unavailable = (): AppError =>
    new AppError("This restaurant is not currently accepting orders.", 403);

  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail) {
    const owner = await prisma.user.findUnique({
      where: { id: restaurant.ownerId },
      select: { email: true },
    });
    if (owner?.email?.trim().toLowerCase() === adminEmail) {
      return;
    }
  }

  if (restaurant.status !== "Active") {
    throw unavailable();
  }

  const sub = await prisma.subscription.findUnique({
    where: { restaurantId: restaurant.id },
  });
  if (sub) {
    const isExpired =
      sub.status === "EXPIRED" ||
      sub.status === "CANCELLED" ||
      (sub.endsAt !== null && sub.endsAt.getTime() < Date.now());
    if (isExpired) {
      throw unavailable();
    }
  }
}

export async function getPublicMenuBySlug(
  slug: string,
): Promise<PublicMenuResponse> {
  const restaurant = await prisma.restaurant.findUnique({
    where: { slug },
  });
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }
  return buildPublicMenuResponse(restaurant);
}

/**
 * Public menu lookup by table QR token. Used by /customer/menu when the URL
 * was produced by scanning a table's QR code. Resolving by token ties the
 * menu the customer sees to the exact restaurant + table of the scan, and
 * surfaces the table number for the header / order summary.
 */
export interface PublicMenuByQrResponse extends PublicMenuResponse {
  /** Present when the QR token resolves to a known table. */
  tableNumber: number | null;
}

export async function getPublicMenuByQrToken(
  qrToken: string,
): Promise<PublicMenuByQrResponse> {
  // The token may be missing / invalid (a customer who edited the URL). In
  // that case we still cannot safely load a menu, so reject it.
  const table = await prisma.table.findUnique({
    where: { qrToken },
    include: { restaurant: true },
  });
  if (!table) {
    throw new AppError("Invalid table QR code", 400);
  }
  const base = await buildPublicMenuResponse(table.restaurant);
  return { ...base, tableNumber: table.number };
}

async function buildPublicMenuResponse(
  restaurant: Restaurant,
): Promise<PublicMenuResponse> {
  // Suspended/expired restaurants are not customer-visible (see
  // assertRestaurantAcceptingPublic). Applies to both the slug and QR
  // menu lookups, which both funnel through this builder.
  await assertRestaurantAcceptingPublic(restaurant);

  const [rawItems, allCategories] = await Promise.all([
    prisma.menuItem.findMany({
      where: { restaurantId: restaurant.id, available: true },
      orderBy: { category: "asc" },
    }),
    prisma.menuCategory.findMany({
      where: { restaurantId: restaurant.id },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
  ]);

  // Phase 19: items in INACTIVE categories are hidden from customers.
  // Legacy rows without a categoryId resolve by name: an item whose
  // legacy name belongs to an inactive category is likewise hidden;
  // unmatched legacy names stay visible (appended after known groups).
  const activeById = new Map(
    allCategories.filter((c) => c.active).map((c) => [c.id, c]),
  );
  const inactiveNames = new Set(
    allCategories.filter((c) => !c.active).map((c) => c.name.toLowerCase()),
  );
  const sortOrderById = new Map(allCategories.map((c) => [c.id, c.sortOrder]));
  const sortOrderByName = new Map(
    allCategories.map((c) => [c.name.toLowerCase(), c.sortOrder]),
  );
  const items = rawItems
    .filter((item) => {
      if (item.categoryId) return activeById.has(item.categoryId);
      return !inactiveNames.has(item.category.toLowerCase());
    })
    .sort((a, b) => {
      const rank = (item: (typeof rawItems)[number]) =>
        item.categoryId
          ? (sortOrderById.get(item.categoryId) ?? Number.MAX_SAFE_INTEGER)
          : (sortOrderByName.get(item.category.toLowerCase()) ??
            Number.MAX_SAFE_INTEGER);
      return (
        rank(a) - rank(b) ||
        a.category.localeCompare(b.category) ||
        a.name.localeCompare(b.name)
      );
    });

  // Phase 18: evaluate the (normalized) schedule once at response time.
  // Legacy {open,close} blobs normalize to the weekly shape on read;
  // stored data is never mutated here.
  const now = new Date();
  const schedule = normalizeOperatingHours(restaurant.operatingHours);
  const openNow = isOpenAt(schedule, now);

  const info: PublicRestaurantInfo = {
    id: restaurant.id,
    name: restaurant.name,
    slug: restaurant.slug,
    address: restaurant.address,
    phone: restaurant.phone,
    description: restaurant.description ?? null,
    logoUrl: restaurant.logoUrl,
    settings:
      restaurant.settings && typeof restaurant.settings === "object"
        ? (restaurant.settings as Record<string, unknown>)
        : null,
    operatingHours: schedule,
    isOpenNow: openNow,
    todayHours: getTodayHours(schedule, now),
    nextOpeningTime: openNow
      ? null
      : getNextOpeningTime(schedule, now)?.toISOString() ?? null,
    closesAt: openNow
      ? getClosingTime(schedule, now)?.toISOString() ?? null
      : null,
  };

  return {
    restaurant: info,
    categories: allCategories
      .filter((c) => c.active)
      .map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder })),
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      price: item.price,
      imageUrl: item.imageUrl,
      category: item.category,
      categoryId: item.categoryId,
    })),
  };
}

/**
 * Public order creation: a customer places an order on the table whose QR
 * token they scanned. No auth required — the customer's device only ever
 * supplies the QR token, which the backend uses to resolve BOTH the table
 * and its owning restaurant. This prevents a customer from editing a
 * restaurantId/tableId in the browser and placing an order for a different
 * restaurant.
 *
 * The order is created with status "New" and the table is marked
 * "Occupied". A disabled table (enabled = false) is rejected so it cannot
 * accept new orders.
 *
 * @returns the created order with its computed number, totals, and items.
 */
export interface PublicCreateOrderInput {
  items: Array<{
    menuItemId: string;
    quantity: number;
  }>;
  /**
   * Client-minted idempotency token (16–64 chars, e.g. 32 hex chars). When
   * present, a repeated request with the same key returns the already-created
   * order instead of duplicating it.
   *
   * Optional: the QR-token rate limiter (5 / minute) already prevents
   * rapid-fire duplicates. The key just upgrades a *legitimate* retry
   * (a "Place Order" tap that timed out on the wire) from "409" to
   * "201 (same order as before)" so the customer is never confused about
   * whether their order went through.
   */
  orderKey?: string;
}

/**
 * Public-safe order line. Only the fields a customer needs to see are
 * included — no internal ids, no menu-item foreign keys.
 */
export interface PublicOrderItem {
  /** Order-line id — needed by the customer to cancel this specific item. */
  id: string;
  name: string;
  quantity: number;
  price: number;
  /** Line cancellation state: "Active" | "Cancelled". */
  status: string;
}

/**
 * Public-safe order DTO returned by the customer order endpoint.
 *
 * Deliberately excludes internal identifiers (order id, tableId,
 * restaurantId), the idempotency key, and payment internals. The customer
 * only needs the human-readable order number, the current status, the
 * table number, the totals, and the ordered lines.
 */
export interface PublicOrderResponse {
  number: number;
  status: string;
  tableNumber: number | null;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  placedAt: Date;
  items: PublicOrderItem[];
}

export interface PublicCreateOrderResponse {
  order: PublicOrderResponse;
  /**
   * The raw customer tracking token. Returned to the customer **once**, in the
   * successful creation response. Only its SHA-256 hash is persisted on the
   * order, so this value cannot be recovered from the database afterwards.
   */
  trackingToken: string;
}

/**
 * Map a full Prisma order (with items) to the public-safe response shape.
 * Keep this whitelist explicit: adding a field here is the only way it can
 * reach an unauthenticated customer.
 */
function toPublicOrderResponse(
  order: Order & { items: OrderItem[] },
  tableNumber: number | null,
): PublicOrderResponse {
  return {
    number: order.number,
    status: order.status,
    tableNumber,
    subtotal: order.subtotal,
    tax: order.tax,
    discount: order.discount,
    total: order.total,
    placedAt: order.placedAt,
    items: order.items.map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      price: item.price,
      status: item.status ?? "Active",
    })),
  };
}

/**
 * Issue a fresh tracking token for an existing order and persist only its hash.
 *
 * Used on a legitimate idempotent retry (the customer tapped "Place Order"
 * again because the first response was lost). The retry succeeds and gets a
 * working link again. Trade-off: the order stores a single hash, so once a new
 * token is issued the previously issued link stops working.
 */
async function rotateOrderTrackingToken(orderId: string): Promise<string> {
  const { token, hash } = generateOrderTrackingToken();
  await prisma.order.update({
    where: { id: orderId },
    data: { trackingTokenHash: hash },
  });
  return token;
}

/**
 * Create a public order for the table identified by `qrToken`.
 *
 * The token is the single source of truth for which table — and therefore
 * which restaurant — the order belongs to; the backend resolves both from
 * the token so a client can't redirect an order to a different restaurant.
 */
export async function createPublicOrder(
  qrToken: string,
  input: PublicCreateOrderInput,
): Promise<PublicCreateOrderResponse> {
  // Resolve the table (and its restaurant) from the QR token alone. A
  // missing / stale / regenerated token yields no table.
  const table = await prisma.table.findFirst({
    where: { qrToken },
    include: { restaurant: true },
  });
  if (!table) {
    throw new AppError("Invalid table QR code", 400);
  }
  const restaurant = table.restaurant;

  // A disabled table must not accept new orders.
  if (!table.enabled) {
    throw new AppError("This table is not accepting new orders", 400);
  }

  // Suspended restaurants and expired/cancelled subscriptions must not
  // accept customer orders — enforced server-side here, on the only
  // resolution path (QR token → table → restaurant), so it cannot be
  // bypassed by editing the request in the browser. See
  // assertRestaurantAcceptingPublic for the exact rules.
  await assertRestaurantAcceptingPublic(restaurant);

  // Operating-hours gate (Phase 18): evaluated after the
  // suspension/subscription gate (which takes precedence) and before any
  // menu processing. A single `now` instant is used for the whole
  // decision. Authenticated/manual orders (POST /api/orders) are NOT
  // gated — only this public QR flow is.
  {
    const now = new Date();
    const schedule = normalizeOperatingHours(restaurant.operatingHours);
    if (!isOpenAt(schedule, now)) {
      throw new AppError(
        closedMessage(schedule, now),
        403,
        "RESTAURANT_CLOSED",
      );
    }
  }

  // Verify the menu items belong to this restaurant AND are currently
  // available. We fetch only available items so a disabled item is rejected
  // even if the customer loaded the menu before it was turned off. Prices
  // are read from the database so the client cannot override them.
  const itemsToCreate = await prisma.menuItem.findMany({
    where: {
      id: { in: input.items.map((i) => i.menuItemId) },
      restaurantId: restaurant.id,
      available: true,
    },
  });
  const menuItemMap = new Map(itemsToCreate.map((i) => [i.id, i]));

  // Detect any requested item that is missing, owned by another restaurant,
  // or no longer available, and reject the whole order in that case. We do a
  // single look-up of the requested ids (regardless of availability) to tell
  // the two failure modes apart precisely.
  const requestedItemIds = Array.from(
    new Set(input.items.map((i) => i.menuItemId)),
  );
  const missingIds = requestedItemIds.filter((id) => !menuItemMap.has(id));
  if (missingIds.length > 0) {
    const ownedButUnavailable = await prisma.menuItem.findMany({
      where: { id: { in: missingIds }, restaurantId: restaurant.id },
      select: { id: true, available: true },
    });
    if (ownedButUnavailable.length > 0) {
      // The item belongs to this restaurant but is no longer available.
      throw new AppError(
        "One or more selected items is no longer available",
        400,
      );
    }
    // Otherwise the id belongs to a different restaurant (or does not exist).
    throw new AppError(
      `Menu item ${missingIds[0]} not found`,
      404,
    );
  }

  const orderItems: Array<{
    menuItemId: string;
    name: string;
    quantity: number;
    price: number;
  }> = [];
  for (const item of input.items) {
    const menu = menuItemMap.get(item.menuItemId);
    // Guaranteed non-null: the loop above already rejected any requested id
    // that is not an available item of this restaurant.
    if (!menu) {
      throw new AppError(`Menu item ${item.menuItemId} not found`, 404);
    }
    orderItems.push({
      menuItemId: menu.id,
      name: menu.name,
      quantity: item.quantity,
      price: menu.price,
    });
  }

  // Always use the restaurant's configured tax rate as the authoritative
  // source. The frontend-sent taxRate is ignored to prevent a customer
  // from overriding the restaurant's tax configuration. resolveTaxRate
  // validates the stored fraction and falls back to 0.
  const taxRate = resolveTaxRate(restaurant.settings);

  // Public customers are not authorized to apply discounts. The controller
  // rejects any non-zero value before this point; persist 0 as defence in
  // depth so a manipulated request can never reduce or zero out the total.
  const discount = 0;

  const subtotal = orderItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  const tax = computeTax(subtotal, taxRate);
  const total = Math.max(0, subtotal + tax - discount);

  // Idempotency: when the client supplied an orderKey, look for an order
  // that was already created under that key (e.g. the previous tap landed
  // but the response was lost, so the customer tapped again). If one
  // exists, return it instead of creating a second — a double-tap on
  // "Place Order" never duplicates the order.
  //
  // The lookup is scoped to this restaurant AND table. `orderKey` is unique
  // across the whole table, but scoping here guarantees that a key minted
  // for one restaurant/table can never return another tenant's order (and
  // a cross-tenant collision falls through to a P2002 → 409 rather than a
  // data leak).
  if (input.orderKey) {
    const existing = await prisma.order.findFirst({
      where: {
        orderKey: input.orderKey,
        restaurantId: restaurant.id,
        tableId: table.id,
      },
      include: { items: true },
    });
    if (existing) {
      // Legitimate retry: rotate the capability so the customer gets a fresh
      // working tracking link without exposing another tenant's order. The
      // scoped lookup above guarantees the order belongs to this restaurant
      // and table.
      const trackingToken = await rotateOrderTrackingToken(existing.id);
      return {
        order: toPublicOrderResponse(existing, table.number),
        trackingToken,
      };
    }
  }

  // Next order number is allocated inside the creation transaction below,
  // under a per-restaurant advisory lock (see the transaction).

  // Generate the customer's tracking capability. Only the SHA-256 hash is
  // persisted (inside the transaction); the raw token is returned exactly once
  // in the successful creation response below and is never stored or logged.
  const { token: trackingToken, hash: trackingTokenHash } =
    generateOrderTrackingToken();

  // Create the order + items in a transaction, and mark the table occupied.
  //
  // Idempotency: when the client supplied an orderKey, the unique-index on
  // `orders.orderKey` protects against a *concurrent* duplicate (two taps
  // that land at the same instant). If Prisma surfaces a P2002, the first
  // request already committed; we resolve to the existing row rather than
  // propagating the error to the customer (a perceived-failure tap should
  // not produce a confusing 409).
  let createdOrder: Order;
  try {
    createdOrder = await prisma.$transaction(async (tx) => {
      // Serialize number allocation per restaurant (same pattern as the
      // owner-order repository): concurrent creators queue on the lock,
      // then each computes max+1 against the latest committed rows, so
      // displayed numbers stay unique per restaurant.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${restaurant.id}))`;
      const maxNum = await tx.order.aggregate({
        where: { restaurantId: restaurant.id },
        _max: { number: true },
      });
      const number = (maxNum._max.number ?? 0) + 1;
      const created = await tx.order.create({
        data: {
          restaurantId: restaurant.id,
          tableId: table.id,
          number,
          status: "New",
          subtotal,
          tax,
          discount,
          total,
          orderKey: input.orderKey ?? randomUUID(),
          trackingTokenHash,
        },
      });
      if (orderItems.length > 0) {
        await tx.orderItem.createMany({
          data: orderItems.map((item) => ({
            orderId: created.id,
            menuItemId: item.menuItemId,
            name: item.name,
            quantity: item.quantity,
            price: item.price,
          })),
        });
      }
      await tx.table.update({
        where: { id: table.id },
        data: { status: "Occupied" },
      });
      return created;
    });
  } catch (err) {
    if (
      input.orderKey &&
      typeof err === "object" &&
      err !== null &&
      (err as { code?: string }).code === "P2002"
    ) {
      // A concurrent identical request committed first. Resolve to it,
      // but only within this restaurant + table (same scoping as above).
      const existing = await prisma.order.findFirst({
        where: {
          orderKey: input.orderKey,
          restaurantId: restaurant.id,
          tableId: table.id,
        },
        include: { items: true },
      });
      if (existing) {
        // Concurrent duplicate: rotate to a fresh capability as on the normal
        // retry path, still scoped to this restaurant + table.
        const freshToken = await rotateOrderTrackingToken(existing.id);
        return {
          order: toPublicOrderResponse(existing, table.number),
          trackingToken: freshToken,
        };
      }
    }
    throw err;
  }
  const order = createdOrder;

  // Re-fetch with items so the response is complete.
  const orderWithItems = await prisma.order.findUniqueOrThrow({
    where: { id: order.id },
    include: { items: true, table: true },
  });

  // Notify the restaurant's kitchen/owner screens that a new order just
  // landed. This runs only after the transaction commits, so a failed
  // creation never emits. The restaurantId is the one resolved server-side
  // from the QR token — never the customer-supplied value. The REST response
  // below is unchanged; this is purely an additional real-time signal.
  emitOrderEvent(restaurant.id, "order:new", orderWithItems);

  // Save notification and emit notification:new event.
  try {
    await createNotification({
      restaurantId: restaurant.id,
      orderId: orderWithItems.id,
      type: "ORDER_NEW",
      title: "New order received",
      // The table number is the one resolved server-side from the QR token.
      message: `Order #${orderWithItems.number} · Table ${table.number} has been placed.`,
    });
  } catch (error) {
    console.error("Failed to create new order notification:", error);
  }

  return {
    order: toPublicOrderResponse(orderWithItems, table.number),
    trackingToken,
  };
}

/**
 * Public order tracking by customer-supplied token.
 *
 * The token is a bearer capability: the caller is authorized to read exactly
 * the order whose stored hash matches. The raw token is hashed here and looked
 * up by the unique `trackingTokenHash` column, so the database never needs the
 * raw value. Only public-safe fields are returned via `toPublicOrderResponse`.
 *
 * Callers must validate the token format first (see
 * `validatePublicOrderTrackingToken`); an unknown hash yields a generic 404
 * identical to a malformed token, avoiding a token-enumeration oracle.
 */
export async function getPublicOrderByTrackingToken(
  rawToken: string,
): Promise<PublicOrderResponse> {
  const trackingTokenHash = hashOrderTrackingToken(rawToken);
  const order = await prisma.order.findUnique({
    where: { trackingTokenHash },
    include: { items: true, table: true },
  });
  if (!order) {
    throw new AppError(ORDER_TRACKING_NOT_FOUND_MESSAGE, 404);
  }
  return toPublicOrderResponse(order, order.table?.number ?? null);
}

/**
 * Cancel a public order by its tracking token (bearer capability, same
 * credential as tracking — the caller can cancel only the order whose
 * token they hold, never another customer's or restaurant's order).
 *
 * Policy: only an order still in "New" may be cancelled by the customer.
 * Once preparation starts (Preparing or beyond, terminal states included)
 * cancellation is refused with 409.
 *
 * Concurrency: the status pre-check is only a fast path for a precise
 * error. The authoritative guard is the conditional
 * `updateMany({ id, status: "New" })` — if the kitchen advanced the order
 * between the lookup and the update, the count is 0 and we refuse with
 * 409 instead of cancelling a Preparing order. On success the table is
 * released (same terminal-state rule as the owner flow) and the
 * restaurant's screens are notified via the existing Socket.IO event +
 * stored notification, after the update has persisted.
 *
 * @throws AppError (404) generic tracking-link error for malformed/unknown tokens.
 * @throws AppError (409) when the order is no longer in "New".
 */
export async function cancelPublicOrderByTrackingToken(
  rawToken: string,
): Promise<PublicOrderResponse> {
  if (!isValidOrderTrackingTokenFormat(rawToken)) {
    throw new AppError(ORDER_TRACKING_NOT_FOUND_MESSAGE, 404);
  }
  const trackingTokenHash = hashOrderTrackingToken(rawToken);
  const order = await prisma.order.findUnique({
    where: { trackingTokenHash },
    include: { table: true },
  });
  if (!order) {
    throw new AppError(ORDER_TRACKING_NOT_FOUND_MESSAGE, 404);
  }
  if (order.status !== "New") {
    throw new AppError("This order can no longer be cancelled.", 409);
  }

  const result = await prisma.order.updateMany({
    where: { id: order.id, status: "New" },
    data: { status: "Cancelled" },
  });
  if (result.count !== 1) {
    // Lost the race with a concurrent kitchen status change.
    throw new AppError("This order can no longer be cancelled.", 409);
  }

  if (order.tableId) {
    await prisma.table.updateMany({
      where: { id: order.tableId, restaurantId: order.restaurantId },
      data: { status: "Available" },
    });
  }

  emitOrderEvent(order.restaurantId, "order:status", {
    orderId: order.id,
    status: "Cancelled",
  });

  try {
    await createNotification({
      restaurantId: order.restaurantId,
      orderId: order.id,
      type: "ORDER_STATUS",
      title: "Order cancelled by customer",
      message: order.table
        ? `Order #${order.number} · Table ${order.table.number} was cancelled by the customer.`
        : `Order #${order.number} was cancelled by the customer.`,
    });
  } catch (error) {
    console.error("Failed to create cancellation notification:", error);
  }

  const updated = await prisma.order.findUniqueOrThrow({
    where: { id: order.id },
    include: { items: true, table: true },
  });
  return toPublicOrderResponse(updated, updated.table?.number ?? order.table?.number ?? null);
}

/**
 * Cancel ONE line item of a public order, by tracking token.
 *
 * Eligibility: the parent order must still be "New" (preparation not
 * started) and the item must belong to that order and still be Active.
 * The item row is kept with status "Cancelled" (history is preserved);
 * totals are recalculated from the remaining Active items using the same
 * rules as order creation (DB prices, restaurant settings tax rate,
 * stored discount). If every item is cancelled the parent order
 * transitions to Cancelled and its table is released, matching the
 * whole-order cancellation lifecycle.
 *
 * Concurrency: cancellations of items on the same order serialize on the
 * order row lock (`SELECT … FOR UPDATE`) taken inside the transaction, and
 * the item flip itself is a conditional update on `status: "Active"`. A
 * simultaneous second cancellation therefore either re-reads fresh state
 * after the first commits (correct totals both times) or is refused when
 * the same item was already cancelled — totals cannot be corrupted by a
 * stale read. After commit, the kitchen gets the specific item event
 * (full updated order) plus the usual `order:status` event and a stored
 * notification naming the cancelled item.
 *
 * @throws AppError (404) generic tracking-link error for malformed/unknown
 *   tokens and for items that are not part of the token's order.
 * @throws AppError (409) when the order is no longer New, or the item is
 *   already cancelled.
 */
export async function cancelPublicOrderItemByTrackingToken(
  rawToken: string,
  itemId: string,
): Promise<PublicOrderResponse> {
  if (!isValidOrderTrackingTokenFormat(rawToken)) {
    throw new AppError(ORDER_TRACKING_NOT_FOUND_MESSAGE, 404);
  }
  const trackingTokenHash = hashOrderTrackingToken(rawToken);
  const order = await prisma.order.findUnique({
    where: { trackingTokenHash },
    include: { items: true, table: true, restaurant: true },
  });
  if (!order) {
    throw new AppError(ORDER_TRACKING_NOT_FOUND_MESSAGE, 404);
  }
  if (order.status !== "New") {
    throw new AppError("This order can no longer be cancelled.", 409);
  }
  const item = order.items.find((i) => i.id === itemId);
  if (!item) {
    // Not part of this order (another order's / restaurant's item, or
    // nonexistent) — indistinguishable from an unknown link by design.
    throw new AppError(ORDER_TRACKING_NOT_FOUND_MESSAGE, 404);
  }
  if (item.status === "Cancelled") {
    throw new AppError("This item is already cancelled.", 409);
  }

  // Preserve the tax rate this order was created with (derived from its
  // stored totals) instead of the restaurant's CURRENT setting: changing the
  // tax configuration must never retroactively alter an existing order.
  const taxRate = resolveOrderTaxRate(order, order.restaurant.settings);

  let parentCancelled = false;
  await prisma.$transaction(async (tx) => {
    // Serialize cancellations (and status advances) on this order's row.
    await tx.$queryRaw`SELECT id FROM "orders" WHERE id = ${order.id} FOR UPDATE`;

    const fresh = await tx.order.findUnique({
      where: { id: order.id },
      select: { status: true },
    });
    if (!fresh || fresh.status !== "New") {
      throw new AppError("This order can no longer be cancelled.", 409);
    }

    const flipped = await tx.orderItem.updateMany({
      where: { id: itemId, orderId: order.id, status: "Active" },
      data: { status: "Cancelled" },
    });
    if (flipped.count !== 1) {
      throw new AppError("This item is already cancelled.", 409);
    }

    const remaining = await tx.orderItem.findMany({
      where: { orderId: order.id, status: "Active" },
    });
    const subtotal = remaining.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const tax = computeTax(subtotal, taxRate);
    const total = Math.max(0, subtotal + tax - order.discount);
    parentCancelled = remaining.length === 0;

    await tx.order.update({
      where: { id: order.id },
      data: {
        ...(parentCancelled ? { status: "Cancelled" } : {}),
        subtotal,
        tax,
        total,
      },
    });

    if (parentCancelled && order.tableId) {
      await tx.table.updateMany({
        where: { id: order.tableId, restaurantId: order.restaurantId },
        data: { status: "Available" },
      });
    }
  });

  const updated = await prisma.order.findUniqueOrThrow({
    where: { id: order.id },
    include: { items: true, table: true },
  });

  emitOrderEvent(order.restaurantId, "order:item-cancelled", updated);
  emitOrderEvent(order.restaurantId, "order:status", {
    orderId: order.id,
    status: updated.status,
  });

  try {
    await createNotification({
      restaurantId: order.restaurantId,
      orderId: order.id,
      type: "ORDER_STATUS",
      title: "Item cancelled by customer",
      message: order.table
        ? `Order #${order.number} · Table ${order.table.number}: ${item.name} ×${item.quantity} cancelled by the customer.${parentCancelled ? " Order cancelled." : ""}`
        : `Order #${order.number}: ${item.name} ×${item.quantity} cancelled by the customer.${parentCancelled ? " Order cancelled." : ""}`,
    });
  } catch (error) {
    console.error("Failed to create item-cancellation notification:", error);
  }

  return toPublicOrderResponse(updated, updated.table?.number ?? order.table?.number ?? null);
}
