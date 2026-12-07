import { prisma } from "../config/prisma.js";
import { emitOrderEvent } from "../socket.js";
import type {
  MenuItem,
  Order,
  OrderItem,
  Restaurant,
  Table,
} from "../generated/prisma/client.js";
import { AppError } from "../error/AppError.js";
import { randomUUID } from "node:crypto";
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
}

export interface PublicRestaurantInfo {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  phone: string | null;
  logoUrl: string | null;
  settings: Record<string, unknown> | null;
  operatingHours: { open: string | null; close: string | null } | null;
}

export interface PublicMenuResponse {
  restaurant: PublicRestaurantInfo;
  items: PublicMenuItem[];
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
  const items = await prisma.menuItem.findMany({
    where: { restaurantId: restaurant.id, available: true },
    orderBy: { category: "asc" },
  });

  const info: PublicRestaurantInfo = {
    id: restaurant.id,
    name: restaurant.name,
    slug: restaurant.slug,
    address: restaurant.address,
    phone: restaurant.phone,
    logoUrl: restaurant.logoUrl,
    settings:
      restaurant.settings && typeof restaurant.settings === "object"
        ? (restaurant.settings as Record<string, unknown>)
        : null,
    operatingHours:
      restaurant.operatingHours &&
      typeof restaurant.operatingHours === "object"
        ? (restaurant.operatingHours as { open: string | null; close: string | null })
        : null,
  };

  return {
    restaurant: info,
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      price: item.price,
      imageUrl: item.imageUrl,
      category: item.category,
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
  name: string;
  quantity: number;
  price: number;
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
      name: item.name,
      quantity: item.quantity,
      price: item.price,
    })),
  };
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
  // from overriding the restaurant's tax configuration.
  const settingsTaxRate =
    restaurant.settings && typeof restaurant.settings === "object"
      ? (restaurant.settings as { taxRate?: number }).taxRate
      : undefined;
  const taxRate = settingsTaxRate ?? 0;

  // Public customers are not authorized to apply discounts. The controller
  // rejects any non-zero value before this point; persist 0 as defence in
  // depth so a manipulated request can never reduce or zero out the total.
  const discount = 0;

  const subtotal = orderItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  const tax = Math.round(subtotal * taxRate);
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
      return { order: toPublicOrderResponse(existing, table.number) };
    }
  }

  // Next order number (scoped to this restaurant).
  const maxNum = await prisma.order.aggregate({
    where: { restaurantId: restaurant.id },
    _max: { number: true },
  });
  const number = (maxNum._max.number ?? 0) + 1;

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
        return { order: toPublicOrderResponse(existing, table.number) };
      }
    }
    throw err;
  }
  const order = createdOrder;

  // Re-fetch with items so the response is complete.
  const orderWithItems = await prisma.order.findUniqueOrThrow({
    where: { id: order.id },
    include: { items: true },
  });

  // Notify the restaurant's kitchen/owner screens that a new order just
  // landed. This runs only after the transaction commits, so a failed
  // creation never emits. The restaurantId is the one resolved server-side
  // from the QR token — never the customer-supplied value. The REST response
  // below is unchanged; this is purely an additional real-time signal.
  emitOrderEvent(restaurant.id, "order:new", orderWithItems);

  return { order: toPublicOrderResponse(orderWithItems, table.number) };
}
