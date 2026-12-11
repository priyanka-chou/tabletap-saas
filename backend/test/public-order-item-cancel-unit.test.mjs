import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * Mocked unit tests for individual order-item cancellation
 * (POST /api/public/orders/cancel-item,
 * `cancelPublicOrderItemByTrackingToken`).
 *
 * The fake Prisma transaction below is stateful: the conditional item
 * update (`status: "Active"` -> "Cancelled"), the per-order row lock, and
 * the totals recomputation from remaining Active items all operate on the
 * same in-memory rows the service reads, so sequential cancellations and
 * simulated races behave as they would against Postgres. No database,
 * server, or environment configuration is required.
 *
 * Run (from backend/):
 *
 *   npm run build && node --test test/public-order-item-cancel-unit.test.mjs
 *
 * (or simply `npm run test:public-cancel-item`, which builds first).
 */

const { prisma } = await import("../dist/config/prisma.js");
const { cancelPublicOrderItemByTrackingToken } = await import(
  "../dist/services/public.service.js"
);
const { cancelPublicOrderItemHandler } = await import(
  "../dist/controllers/public.controller.js"
);
const { hashOrderTrackingToken } = await import(
  "../dist/utils/orderTrackingToken.js"
);
const { ORDER_TRACKING_NOT_FOUND_MESSAGE } = await import(
  "../dist/validations/orders.validation.js"
);

const TOKEN = "a".repeat(43);
const TOKEN_HASH = hashOrderTrackingToken(TOKEN);

// ── Stubbing (restored after every test) ────────────────────────────────────

const originals = {
  orderFindUnique: prisma.order.findUnique,
  orderFindUniqueOrThrow: prisma.order.findUniqueOrThrow,
  orderUpdateMany: prisma.order.updateMany,
  transaction: prisma.$transaction,
  tableUpdateMany: prisma.table.updateMany,
  notificationCreate: prisma.notification.create,
};

afterEach(() => {
  prisma.order.findUnique = originals.orderFindUnique;
  prisma.order.findUniqueOrThrow = originals.orderFindUniqueOrThrow;
  prisma.order.updateMany = originals.orderUpdateMany;
  prisma.$transaction = originals.transaction;
  prisma.table.updateMany = originals.tableUpdateMany;
  prisma.notification.create = originals.notificationCreate;
});

function makeItem(overrides = {}) {
  return {
    id: "item-1",
    orderId: "order-1",
    menuItemId: "m1",
    name: "Burger",
    quantity: 1,
    price: 100,
    status: "Active",
    ...overrides,
  };
}

/**
 * Stateful fake DB. `forceFlipZero` simulates losing the conditional-update
 * race (another request flipped the item first, inside the lock).
 */
function stubDb({ orderStatus = "New", items, forceFlipZero = false } = {}) {
  const orderRow = {
    id: "order-1",
    restaurantId: "rest-1",
    tableId: "t1",
    number: 7,
    status: orderStatus,
    subtotal: 200,
    tax: 20,
    discount: 0,
    total: 220,
    trackingTokenHash: TOKEN_HASH,
  };
  const itemRows = items.map((i) => ({ ...i }));
  const captured = {
    locks: 0,
    itemUpdates: [],
    orderUpdates: [],
    tableUpdates: [],
    notifications: [],
    findUniqueCalls: 0,
  };

  const withIncludes = () => ({
    ...orderRow,
    items: itemRows,
    table: { number: 3 },
    restaurant: { settings: { taxRate: 0.1 } },
  });

  prisma.order.findUnique = async (args) => {
    captured.findUniqueCalls += 1;
    if (args.where.trackingTokenHash) return withIncludes();
    return { status: orderRow.status };
  };
  prisma.order.findUniqueOrThrow = async () => ({
    ...orderRow,
    items: itemRows,
    table: { number: 3 },
  });

  prisma.$transaction = async (cb) =>
    cb({
      $queryRaw: async () => {
        captured.locks += 1;
        return [{ id: orderRow.id }];
      },
      order: {
        findUnique: async () => ({ status: orderRow.status }),
        update: async (args) => {
          captured.orderUpdates.push(args);
          Object.assign(orderRow, args.data);
          return orderRow;
        },
      },
      orderItem: {
        updateMany: async (args) => {
          captured.itemUpdates.push(args);
          if (forceFlipZero) return { count: 0 };
          const it = itemRows.find(
            (i) => i.id === args.where.id && i.orderId === args.where.orderId && i.status === args.where.status,
          );
          if (!it) return { count: 0 };
          it.status = args.data.status;
          return { count: 1 };
        },
        findMany: async (args) =>
          itemRows.filter((i) => i.orderId === args.where.orderId && i.status === args.where.status),
      },
      table: {
        updateMany: async (args) => {
          captured.tableUpdates.push(args);
          return { count: 1 };
        },
      },
    });

  prisma.table.updateMany = async (args) => {
    captured.tableUpdates.push(args);
    return { count: 1 };
  };
  prisma.notification.create = async (args) => {
    captured.notifications.push(args.data);
    return { id: "notif-1", ...args.data, order: { table: { number: 3 } } };
  };

  return { captured, orderRow, itemRows };
}

const BURGER_FRIES = [
  makeItem(),
  makeItem({ id: "item-2", menuItemId: "m2", name: "Fries", quantity: 2, price: 50 }),
];

async function assertRejectsWith(promise, status, message) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.status, status);
    if (message !== undefined) assert.equal(err.message, message);
    return true;
  });
}

// ── Happy paths ──────────────────────────────────────────────────────────────

test("cancelling one item keeps others active and recomputes totals (incl. tax)", async () => {
  const { captured } = stubDb({ items: BURGER_FRIES });

  const result = await cancelPublicOrderItemByTrackingToken(TOKEN, "item-1");

  // Selective state change: only the targeted item flipped.
  assert.deepEqual(captured.itemUpdates[0].where, { id: "item-1", orderId: "order-1", status: "Active" });
  assert.deepEqual(captured.itemUpdates[0].data, { status: "Cancelled" });
  assert.equal(captured.locks, 1, "per-order row lock taken inside the transaction");

  const byId = Object.fromEntries(result.items.map((i) => [i.id, i]));
  assert.equal(byId["item-1"].status, "Cancelled");
  assert.equal(byId["item-2"].status, "Active");

  // Remaining active: Fries 2 × ₹50 = 100 subtotal, 10% tax = 10, total 110.
  assert.equal(result.subtotal, 100);
  assert.equal(result.tax, 10);
  assert.equal(result.total, 110);
  assert.equal(result.status, "New", "parent order stays New while items remain");
  assert.equal(captured.tableUpdates.length, 0, "table not released while order lives");

  // Kitchen notification names the specific cancelled item.
  assert.equal(captured.notifications.length, 1);
  assert.match(captured.notifications[0].message, /Burger ×1 cancelled/);
});

test("cancelling a second item after the first: totals reach zero and parent cancels + releases table", async () => {
  const { captured, orderRow } = stubDb({ items: BURGER_FRIES });

  await cancelPublicOrderItemByTrackingToken(TOKEN, "item-1");
  const result = await cancelPublicOrderItemByTrackingToken(TOKEN, "item-2");

  assert.equal(result.status, "Cancelled");
  assert.equal(result.subtotal, 0);
  assert.equal(result.tax, 0);
  assert.equal(result.total, 0);
  assert.ok(result.items.every((i) => i.status === "Cancelled"));
  assert.equal(orderRow.status, "Cancelled");

  // Table released exactly once — by the cancelling transaction that
  // emptied the order (both cancellations share the same table).
  assert.equal(captured.tableUpdates.length, 1);
  assert.deepEqual(captured.tableUpdates[0].where, { id: "t1", restaurantId: "rest-1" });
  assert.match(captured.notifications[1].message, /Order cancelled\./);
});

test("cancelled item rows are preserved (not deleted) for history", async () => {
  const { itemRows } = stubDb({ items: BURGER_FRIES });

  await cancelPublicOrderItemByTrackingToken(TOKEN, "item-1");

  assert.equal(itemRows.length, 2, "no order-item row was removed");
  assert.equal(itemRows.find((i) => i.id === "item-1").status, "Cancelled");
});

// ── Eligibility ──────────────────────────────────────────────────────────────

for (const status of ["Preparing", "Ready", "Served", "Completed", "Cancelled"]) {
  test(`${status} parent order: item cancellation refused with 409`, async () => {
    const { captured } = stubDb({ orderStatus: status, items: BURGER_FRIES });

    await assertRejectsWith(
      cancelPublicOrderItemByTrackingToken(TOKEN, "item-1"),
      409,
      "This order can no longer be cancelled.",
    );
    assert.equal(captured.itemUpdates.length, 0);
    assert.equal(captured.notifications.length, 0);
  });
}

test("already-cancelled item: refused with 409 before any update", async () => {
  const items = [makeItem({ status: "Cancelled" }), BURGER_FRIES[1]];
  const { captured } = stubDb({ items });

  await assertRejectsWith(
    cancelPublicOrderItemByTrackingToken(TOKEN, "item-1"),
    409,
    "This item is already cancelled.",
  );
  assert.equal(captured.itemUpdates.length, 0);
  assert.equal(captured.locks, 0, "transaction never opened for a pre-known refusal");
});

test("repeating a successful cancellation is refused (second attempt 409)", async () => {
  stubDb({ items: BURGER_FRIES });

  await cancelPublicOrderItemByTrackingToken(TOKEN, "item-1");
  await assertRejectsWith(
    cancelPublicOrderItemByTrackingToken(TOKEN, "item-1"),
    409,
    "This item is already cancelled.",
  );
});

// ── Concurrency ──────────────────────────────────────────────────────────────

test("race: conditional flip matching 0 rows refuses with 409 and no side effects", async () => {
  const { captured } = stubDb({ items: BURGER_FRIES, forceFlipZero: true });

  await assertRejectsWith(
    cancelPublicOrderItemByTrackingToken(TOKEN, "item-1"),
    409,
    "This item is already cancelled.",
  );
  assert.equal(captured.orderUpdates.length, 0, "totals untouched when the race is lost");
  assert.equal(captured.tableUpdates.length, 0);
  assert.equal(captured.notifications.length, 0);
});

// ── Token / ownership security ───────────────────────────────────────────────

test("item from another order: generic 404, no transaction opened", async () => {
  const { captured } = stubDb({ items: BURGER_FRIES });

  await assertRejectsWith(
    cancelPublicOrderItemByTrackingToken(TOKEN, "item-of-another-order"),
    404,
    ORDER_TRACKING_NOT_FOUND_MESSAGE,
  );
  assert.equal(captured.locks, 0);
  assert.equal(captured.itemUpdates.length, 0);
});

test("malformed token: generic 404 with no lookup", async () => {
  const { captured } = stubDb({ items: BURGER_FRIES });

  await assertRejectsWith(
    cancelPublicOrderItemByTrackingToken("short", "item-1"),
    404,
    ORDER_TRACKING_NOT_FOUND_MESSAGE,
  );
  assert.equal(captured.findUniqueCalls, 0);
});

test("unknown well-formed token: generic 404", async () => {
  const { captured } = stubDb({ items: BURGER_FRIES });
  // Lookup by hash misses: simulate by making findUnique return null.
  prisma.order.findUnique = async () => null;

  await assertRejectsWith(
    cancelPublicOrderItemByTrackingToken(TOKEN, "item-1"),
    404,
    ORDER_TRACKING_NOT_FOUND_MESSAGE,
  );
  assert.equal(captured.itemUpdates.length, 0);
});

// ── Handler ──────────────────────────────────────────────────────────────────

function invokeCancelItem(body) {
  return new Promise((resolve) => {
    const res = {
      statusCode: undefined,
      body: undefined,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; return this; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; resolve({ res: this, error: null }); return this; },
    };
    cancelPublicOrderItemHandler({ body }, res, (err) => resolve({ res, error: err ?? null }));
  });
}

test("handler: valid item cancellation -> 200 'Item cancelled successfully'", async () => {
  stubDb({ items: BURGER_FRIES });

  const { res, error } = await invokeCancelItem({ token: TOKEN, itemId: "item-2" });

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message, "Item cancelled successfully");
  assert.equal(res.body.data.items.find((i) => i.id === "item-2").status, "Cancelled");
  assert.equal(res.body.data.items.find((i) => i.id === "item-1").status, "Active");
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("handler: missing itemId -> 400", async () => {
  stubDb({ items: BURGER_FRIES });

  const { res, error } = await invokeCancelItem({ token: TOKEN });

  assert.equal(res.statusCode, undefined);
  assert.equal(error?.status, 400);
  assert.match(error?.message ?? "", /itemId is required/);
});
