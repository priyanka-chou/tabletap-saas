import { prisma } from "../config/prisma.js";
import type {
  MenuItem,
  Order,
  OrderItem,
  Restaurant,
  Table,
} from "../generated/prisma/client.js";
import { AppError } from "../error/AppError.js";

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
 * Public order creation: a customer places an order on a specific table
 * at a specific restaurant (identified by slug). No auth required — the
 * table number in the query is trusted from the customer's device.
 *
 * The order is created with status "New" and the table is marked
 * "Occupied". This mirrors the authenticated createOrder service but is
 * keyed by slug instead of restaurantId.
 *
 * @returns the created order with its computed number, totals, and items.
 */
export interface PublicCreateOrderInput {
  tableNumber: number;
  items: Array<{
    menuItemId: string;
    quantity: number;
  }>;
  taxRate?: number;
  discount?: number;
}

export interface PublicCreateOrderResponse {
  order: Order & { items: OrderItem[] };
}

export async function createPublicOrder(
  slug: string,
  input: PublicCreateOrderInput,
): Promise<PublicCreateOrderResponse> {
  const restaurant = await prisma.restaurant.findUnique({
    where: { slug },
  });
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  // Find the table by number within this restaurant.
  const table = await prisma.table.findFirst({
    where: { restaurantId: restaurant.id, number: input.tableNumber },
  });
  if (!table) {
    throw new AppError("Table not found for this restaurant", 404);
  }

  // Verify the menu items belong to this restaurant and fetch their
  // names + prices (so the order snapshots the price at the time of the
  // order, not the menu's current price).
  const itemsToCreate = await prisma.menuItem.findMany({
    where: {
      id: { in: input.items.map((i) => i.menuItemId) },
      restaurantId: restaurant.id,
    },
  });
  const menuItemMap = new Map(itemsToCreate.map((i) => [i.id, i]));

  const orderItems: Array<{
    menuItemId: string;
    name: string;
    quantity: number;
    price: number;
  }> = [];
  for (const item of input.items) {
    const menu = menuItemMap.get(item.menuItemId);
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
  const discount = input.discount ?? 0;

  const subtotal = orderItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  const tax = Math.round(subtotal * taxRate);
  const total = Math.max(0, subtotal + tax - discount);

  // Next order number (scoped to this restaurant).
  const maxNum = await prisma.order.aggregate({
    where: { restaurantId: restaurant.id },
    _max: { number: true },
  });
  const number = (maxNum._max.number ?? 0) + 1;

  // Create the order + items in a transaction, and mark the table occupied.
  const order = await prisma.$transaction(async (tx) => {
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

  // Re-fetch with items so the response is complete.
  const orderWithItems = await prisma.order.findUniqueOrThrow({
    where: { id: order.id },
    include: { items: true },
  });

  return { order: orderWithItems };
}
