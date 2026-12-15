import {
  orderRepository,
  type CreateOrderData,
  type CreateOrderItem,
} from "../repositories/orders.repository.js";
import { tableRepository } from "../repositories/tables.repository.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import type { Order } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../error/AppError.js";
import { createNotification } from "./notification.service.js";
import {
  assertValidTransition,
  type OrderStatus,
} from "../validations/orders.validation.js";
import type {
  CreateOrderInput,
  UpdateOrderStatusInput,
} from "../validations/orders.validation.js";
import { emitOrderEvent } from "../socket.js";
/**
 * Orders service — business rules for the Orders module.
 *
 * - Order numbers are per-restaurant, monotonically increasing.
 * - Tax is computed from the restaurant's settings.taxRate when the caller
 *   does not pass an explicit taxRate.
 * - Creating an order on a table marks the table "Occupied".
 * - Completing or cancelling an order releases the table to "Available".
 */

// ─── Read ─────────────────────────────────────────────────────────────────

/**
 * List orders for a restaurant, newest first. Optionally filter by status,
 * cap the result set, and/or constrain by a `placedAt` date range.
 */
export async function getOrders(
  restaurantId: string,
  options?: {
    status?: string;
    limit?: number;
    from?: Date;
    to?: Date;
  },
): Promise<Order[]> {
  return orderRepository.findManyByRestaurantId(restaurantId, options);
}

export interface GetOrdersPageOptions {
  status?: string;
  page?: number;
  pageSize?: number;
  from?: Date;
  to?: Date;
}

export interface GetOrdersPageResult {
  orders: Order[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Fetch a single page of orders for a restaurant, newest first. Optionally
 * filter by status and/or a date range on `placedAt`. Returns the page plus
 * the total count so the caller can compute `totalPages`.
 *
 * Defaults: page=1, pageSize=20.
 */
export async function getOrdersPage(
  restaurantId: string,
  options: GetOrdersPageOptions = {},
): Promise<GetOrdersPageResult> {
  // Defence-in-depth normalization (the controller already rejects
  // invalid values with 400): non-finite/negative inputs from any other
  // caller fall back to safe defaults instead of producing negative
  // skips, division-by-zero totals, or unbounded page sizes.
  const page =
    options.page !== undefined &&
    Number.isFinite(options.page) &&
    Math.floor(options.page) >= 1
      ? Math.floor(options.page)
      : 1;
  const rawPageSize =
    options.pageSize !== undefined && Number.isFinite(options.pageSize)
      ? Math.floor(options.pageSize)
      : 20;
  const pageSize = Math.min(Math.max(rawPageSize, 1), 100);
  return orderRepository.findPageByRestaurantId(restaurantId, {
    status: options.status,
    page,
    pageSize,
    from: options.from,
    to: options.to,
  });
}

/**
 * Fetch a single order with its items and table number.
 *
 * @throws AppError (404) when the order does not exist or belongs to a
 *   different restaurant.
 */
export async function getOrder(
  restaurantId: string,
  id: string,
): Promise<Order> {
  const order = await orderRepository.findOrderWithItems(restaurantId, id);
  if (!order) {
    throw new AppError("Order not found", 404);
  }
  return order;
}

// ─── Create ───────────────────────────────────────────────────────────────

/**
 * Create a new order.
 *
 * Steps:
 * 1. Resolve the restaurant (404 if missing).
 * 2. If a tableId is supplied, verify the table belongs to this restaurant
 *    and set it to "Occupied".
 * 3. Compute the next order number for the restaurant.
 * 4. Compute subtotal, tax, discount, total.
 * 5. Persist in a single transaction (order + items).
 * 6. If the table was set to Occupied and the transaction fails, the
 *    transaction rollback leaves the table unchanged (good — the create
 *    was not committed).
 *
 * @returns the created order row (without items; the items are persisted
 *   in the same transaction).
 *
 * @throws AppError (404) when the restaurant or table does not exist.
 */
export async function createOrder(
  restaurantId: string,
  input: CreateOrderInput,
): Promise<Order> {
  const restaurant = await restaurantRepository.findRestaurantById(
    restaurantId,
  );
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  // Resolve tax rate: explicit input wins, else the restaurant's setting.
  // Both are range-checked here as defence in depth (the validator already
  // bounds a client-supplied rate to 0..1, and settings are validated on
  // write; a malformed stored value must never produce absurd tax).
  const rawSettingsTaxRate =
    restaurant.settings && typeof restaurant.settings === "object"
      ? (restaurant.settings as { taxRate?: unknown }).taxRate
      : undefined;
  const settingsTaxRate =
    typeof rawSettingsTaxRate === "number" &&
    Number.isFinite(rawSettingsTaxRate) &&
    rawSettingsTaxRate >= 0 &&
    rawSettingsTaxRate <= 1
      ? rawSettingsTaxRate
      : undefined;
  const clientTaxRate =
    input.taxRate !== undefined &&
    Number.isFinite(input.taxRate) &&
    input.taxRate >= 0 &&
    input.taxRate <= 1
      ? input.taxRate
      : undefined;
  const taxRate = clientTaxRate ?? settingsTaxRate ?? 0;
  const discount = input.discount ?? 0;

  // Verify the table belongs to this restaurant (if provided).
  let tableId: string | null | undefined;
  if (input.tableId) {
    const table = await tableRepository.findTableByRestaurantAndId(
      restaurantId,
      input.tableId,
    );
    if (!table) {
      throw new AppError("Table not found", 404);
    }
    tableId = table.id;
  }

  // Authoritative pricing: lines carrying a menuItemId are priced (and
  // named) from the database — a client-submitted price for a catalog
  // item can never manipulate the totals, and an id belonging to another
  // restaurant (or nothing at all) is rejected. Lines WITHOUT a
  // menuItemId are owner-entered manual items and keep their submitted
  // name/price (there is no catalog row to price them from).
  const requestedIds = Array.from(
    new Set(
      input.items
        .map((item) => item.menuItemId)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  );
  const menuItemById = new Map<string, { name: string; price: number }>();
  if (requestedIds.length > 0) {
    const rows = await prisma.menuItem.findMany({
      where: { id: { in: requestedIds }, restaurantId },
      select: { id: true, name: true, price: true },
    });
    for (const row of rows) {
      menuItemById.set(row.id, { name: row.name, price: row.price });
    }
  }
  const resolvedItems: CreateOrderItem[] = input.items.map((item) => {
    if (!item.menuItemId) {
      return { name: item.name, quantity: item.quantity, price: item.price };
    }
    const catalog = menuItemById.get(item.menuItemId);
    if (!catalog) {
      throw new AppError(`Menu item ${item.menuItemId} not found`, 404);
    }
    return {
      menuItemId: item.menuItemId,
      name: catalog.name,
      quantity: item.quantity,
      price: catalog.price,
    };
  });

  // Compute totals from the resolved (DB-authoritative) lines. Prices and
  // quantities are integers and the tax is rounded once, so totals are
  // exact integer rupees with no floating-point drift.
  const subtotal = resolvedItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  if (discount > subtotal) {
    throw new AppError("Discount cannot exceed the order subtotal", 400);
  }
  const tax = Math.round(subtotal * taxRate);
  const total = subtotal + tax - discount;

  // The human-readable number is allocated by the repository inside the
  // creation transaction under a per-restaurant advisory lock.
  const createData: CreateOrderData = {
    tableId: tableId ?? null,
    status: "New",
    subtotal,
    tax,
    discount,
    total,
    paymentMethod: input.paymentMethod,
    notes: input.notes,
    items: resolvedItems,
    orderKey: input.orderKey,
  };

  // Persist order + items + table Occupied-flip atomically (the
  // repository wraps all three in one transaction, so a failed create can
  // never leave a table flipped without its order, or vice versa).
  //
  // Idempotency: when the supplied orderKey collides with an in-flight
  // insert (two identical requests land at the same instant), Prisma
  // surfaces a P2002 unique-constraint violation. Rather than propagating
  // that as a 409 to the client (which the customer could misread as "your
  // order failed"), resolve it by returning the already-created order —
  // the second attempt is simply a no-op.
  let order: Order;
  try {
    order = await orderRepository.create(restaurantId, createData);
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      (err as { code?: string }).code === "P2002"
    ) {
      const existing = await prisma.order.findFirst({
        // Scope by restaurantId so a key from another tenant can never
        // resolve to (and leak) that tenant's order. A cross-tenant
        // collision therefore re-throws the P2002 → 409 instead.
        where: { orderKey: createData.orderKey, restaurantId },
        include: { items: true },
      });
      if (existing) {
        // A concurrent identical request already committed. Return it;
        // the table's "Occupied" flip is a cosmetic side-effect that was
        // already applied by the first request.
        if (tableId) {
          await tableRepository.update(restaurantId, tableId, {
            status: "Occupied",
          });
        }
        return existing;
      }
    }
    throw err;
  }

  return order;
}

// ─── Status transitions ───────────────────────────────────────────────────

/**
 * Move an order to a new status in the kitchen workflow.
 *
 * Legal moves:
 *   - New → Preparing (exactly one step forward at a time)
 *   - Preparing → Ready → Served → Completed (same, one step at a time)
 *   - Any non-terminal status → Cancelled
 *   - No transitions out of Completed or Cancelled (terminal).
 *
 * Multi-step jumps (e.g. New → Completed, skipping Preparing/Ready/Served)
 * are REJECTED with a 400: the operator must walk the order through each
 * kitchen stage so the KDS board reflects real preparation work. This is
 * the "invalid status transition" hardening the spec calls for.
 *
 * Side effects:
 * - When the order reaches a terminal state (Completed or Cancelled), the
 *   linked table (if any) is released to "Available", atomically with the
 *   status update (a failed update never releases the table).
 * - When the status is "Completed", completedAt is set.
 * - Requesting the status the order is already in is an idempotent no-op:
 *   the current order is returned unchanged (no completedAt rewrite, no
 *   table re-release, no notification, no event). Concurrent duplicate
 *   advances serialize on the order row and collapse the same way.
 *
 * @throws AppError (404) when the order does not exist or belongs to a
 *   different restaurant.
 * @throws ValidationError (400) when the transition is not legal.
 */
/**
 * Actor context for status transitions (Phase 17 RBAC). `undefined`
 * (internal callers / legacy tests) is treated as the owner.
 */
export interface OrderTransitionActor {
  kind: "owner" | "staff";
  staffRole?: import("../types/auth-user.js").StaffRoleKey;
}

/**
 * Per-role transition permissions (Phase 17), checked AFTER the generic
 * workflow legality (`assertValidTransition`):
 *  - OWNER / MANAGER: all otherwise-valid transitions.
 *  - WAITER: →Served, and cancellation only before preparation (from New).
 *  - KITCHEN: New→Preparing and Preparing→Ready only.
 *  - CASHIER: Served→Completed only (payment capture fields ride along
 *    on that transition via the existing input; no gateway involved).
 * Same-status replays are no-ops handled by the caller before this runs.
 *
 * @throws AppError (403) when the actor's role may not perform the move.
 */
export function assertActorCanTransition(
  actor: OrderTransitionActor | undefined,
  from: OrderStatus,
  to: OrderStatus,
): void {
  if (!actor || actor.kind === "owner") return;
  const role = actor.staffRole;
  if (role === "MANAGER") return;
  const allowed =
    (role === "WAITER" &&
      (to === "Served" || (to === "Cancelled" && from === "New"))) ||
    (role === "KITCHEN" &&
      ((from === "New" && to === "Preparing") ||
        (from === "Preparing" && to === "Ready"))) ||
    (role === "CASHIER" && from === "Served" && to === "Completed");
  if (!allowed) {
    throw new AppError(
      "You do not have permission to perform this status transition",
      403,
    );
  }
}

export async function updateOrderStatus(
  restaurantId: string,
  id: string,
  input: UpdateOrderStatusInput,
  actor?: OrderTransitionActor,
): Promise<Order> {
  const order = await orderRepository.findOrderWithItems(restaurantId, id);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  // Idempotent replay (fast path): the order is already at the requested
  // status, so a repeated PATCH (retry after a lost response, double-click
  // from a second kitchen client) returns the current order with NO side
  // effects — no completedAt change, no table re-release, no notification,
  // no event. The authoritative check repeats inside the transaction below
  // for requests that race the winner.
  if (order.status === input.status) {
    return order;
  }

  const isTerminal =
    input.status === "Completed" || input.status === "Cancelled";

  const data: Record<string, unknown> = { status: input.status };
  if (input.paymentMethod) data.paymentMethod = input.paymentMethod;
  if (input.paymentStatus) data.paymentStatus = input.paymentStatus;
  if (input.status === "Completed") {
    data.completedAt = new Date();
  }

  // Serialize concurrent advances on the order row (same pattern as customer
  // item-cancellation in public.service): re-read, validate, update, and the
  // terminal table release happen atomically in one transaction, so a failed
  // update can never release the table and a losing duplicate observes the
  // winner's status and becomes a no-op instead of double-applying.
  const { updated, changed } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} FOR UPDATE`;

    const fresh = await tx.order.findFirst({
      where: { id, restaurantId },
      include: { items: true, table: { select: { id: true, number: true } } },
    });
    if (!fresh) {
      throw new AppError("Order not found", 404);
    }
    if (fresh.status === input.status) {
      return { updated: fresh, changed: false };
    }

    assertValidTransition(fresh.status as OrderStatus, input.status);
    // Phase 17 RBAC: per-role transition permission, checked against the
    // locked fresh status inside the transaction (authoritative).
    assertActorCanTransition(actor, fresh.status as OrderStatus, input.status);

    const saved = await tx.order.update({ where: { id }, data });
    if (isTerminal && fresh.tableId) {
      // Release the table back to Available when the order is settled —
      // inside the same transaction, after the update has succeeded.
      await tx.table.updateMany({
        where: { id: fresh.tableId, restaurantId },
        data: { status: "Available" },
      });
    }
    const full = await tx.order.findFirstOrThrow({
      where: { id: saved.id },
      include: { items: true, table: { select: { id: true, number: true } } },
    });
    return { updated: full, changed: true };
  });

  if (!changed) {
    // Lost the race to an identical concurrent advance: the winner already
    // persisted the change and produced the side effects. Replay exactly
    // that outcome without duplicating them.
    return updated;
  }

  // Notify the restaurant's screens of the status change — only after the
  // update has been persisted. An invalid transition throws in
  // assertValidTransition above, so this never emits for a rejected move.
  // restaurantId is the verified, server-scoped owner (never client-supplied).
  emitOrderEvent(restaurantId, "order:status", {
    orderId: updated.id,
    status: updated.status,
  });

  // Save notification after successful status update.
  try {
    // Table number comes from the persisted order → table relation (never from
    // the client). A table-less order falls back to the plain message.
    const tableNumber = updated.table?.number ?? null;
    await createNotification({
      restaurantId,
      orderId: updated.id,
      type: "ORDER_STATUS",
      title: "Order status updated",
      message:
        tableNumber !== null
          ? `Order #${updated.number} · Table ${tableNumber} is now ${updated.status}.`
          : `Order #${updated.number} is now ${updated.status}.`,
    });
  } catch (error) {
    console.error("Failed to create order status notification:", error);
  }

  return updated;

}
