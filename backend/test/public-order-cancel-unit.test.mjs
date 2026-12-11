import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * Mocked unit tests for customer order cancellation
 * (POST /api/public/orders/cancel, `cancelPublicOrderByTrackingToken`).
 *
 * Policy under test: a customer holding the order's tracking token may
 * cancel ONLY while the order is still "New". Preparing and every later
 * status (Ready/Served/Completed/Cancelled) are refused with 409, and the
 * refusal is race-safe because the authoritative guard is the atomic
 * conditional `updateMany({ id, status: "New" })`.
 *
 * Prisma delegates are stubbed in-memory (restored after each test) — no
 * database, server, or environment configuration is required, and no real
 * orders are touched.
 *
 * Run (from backend/):
 *
 *   npm run build && node --test test/public-order-cancel-unit.test.mjs
 *
 * (or simply `npm run test:public-cancel`, which builds first).
 */

const { prisma } = await import("../dist/config/prisma.js");
const { cancelPublicOrderByTrackingToken } = await import(
  "../dist/services/public.service.js"
);
const { cancelPublicOrderHandler } = await import(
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
  tableUpdateMany: prisma.table.updateMany,
  notificationCreate: prisma.notification.create,
};

afterEach(() => {
  prisma.order.findUnique = originals.orderFindUnique;
  prisma.order.findUniqueOrThrow = originals.orderFindUniqueOrThrow;
  prisma.order.updateMany = originals.orderUpdateMany;
  prisma.table.updateMany = originals.tableUpdateMany;
  prisma.notification.create = originals.notificationCreate;
});

function makeOrder(overrides = {}) {
  return {
    id: "order-1",
    restaurantId: "rest-1",
    tableId: "t1",
    number: 7,
    status: "New",
    subtotal: 100,
    tax: 0,
    discount: 0,
    total: 100,
    placedAt: new Date("2026-12-01T10:00:00.000Z"),
    trackingTokenHash: TOKEN_HASH,
    table: { number: 3 },
    items: [{ name: "Burger", quantity: 1, price: 100 }],
    ...overrides,
  };
}

/**
 * Stub the delegates cancellation uses. `updateCount` simulates the atomic
 * conditional update's outcome (1 = won the race, 0 = status changed
 * concurrently). Returns the captured calls for assertions.
 */
function stubCancel({ order = null, updateCount = 1 } = {}) {
  const captured = {
    findUnique: [],
    updateMany: [],
    tableUpdates: [],
    notifications: [],
  };
  prisma.order.findUnique = async (args) => {
    captured.findUnique.push(args);
    return order;
  };
  prisma.order.updateMany = async (args) => {
    captured.updateMany.push(args);
    return { count: updateCount };
  };
  prisma.table.updateMany = async (args) => {
    captured.tableUpdates.push(args);
    return { count: 1 };
  };
  prisma.notification.create = async (args) => {
    captured.notifications.push(args.data);
    return { id: "notif-1", ...args.data, order: { table: { number: 3 } } };
  };
  prisma.order.findUniqueOrThrow = async () => ({ ...order, status: "Cancelled" });
  return captured;
}

async function assertRejectsWith(promise, status, message) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.status, status);
    if (message !== undefined) assert.equal(err.message, message);
    return true;
  });
}

// ── Happy path ───────────────────────────────────────────────────────────────

test("New order: cancels atomically, releases the table, and notifies the restaurant", async () => {
  const captured = stubCancel({ order: makeOrder() });

  const result = await cancelPublicOrderByTrackingToken(TOKEN);

  assert.equal(result.status, "Cancelled");
  assert.equal(result.number, 7);
  assert.equal(result.tableNumber, 3);

  // Lookup is by bearer-token hash only — no client-supplied ids involved.
  assert.equal(captured.findUnique[0].where.trackingTokenHash, TOKEN_HASH);

  // The authoritative guard: conditional update on id + status New.
  assert.equal(captured.updateMany.length, 1);
  assert.deepEqual(captured.updateMany[0].where, { id: "order-1", status: "New" });
  assert.deepEqual(captured.updateMany[0].data, { status: "Cancelled" });

  // Table released, scoped to the order's own restaurant.
  assert.equal(captured.tableUpdates.length, 1);
  assert.deepEqual(captured.tableUpdates[0].where, { id: "t1", restaurantId: "rest-1" });
  assert.deepEqual(captured.tableUpdates[0].data, { status: "Available" });

  // Restaurant notification recorded (socket emit follows persistence).
  assert.equal(captured.notifications.length, 1);
  assert.equal(captured.notifications[0].restaurantId, "rest-1");
  assert.equal(captured.notifications[0].type, "ORDER_STATUS");
  assert.match(captured.notifications[0].message, /Table 3/);
});

// ── Status policy ────────────────────────────────────────────────────────────

for (const status of ["Preparing", "Ready", "Served", "Completed", "Cancelled"]) {
  test(`${status} order: cancellation refused with 409 and no update attempted`, async () => {
    const captured = stubCancel({ order: makeOrder({ status }) });

    await assertRejectsWith(
      cancelPublicOrderByTrackingToken(TOKEN),
      409,
      "This order can no longer be cancelled.",
    );
    assert.equal(captured.updateMany.length, 0);
    assert.equal(captured.tableUpdates.length, 0);
    assert.equal(captured.notifications.length, 0);
  });
}

// ── Concurrency ──────────────────────────────────────────────────────────────

test("concurrent status change: atomic update losing the race refuses with 409 and no side effects", async () => {
  // Lookup still sees "New", but the conditional update matches 0 rows
  // because the kitchen advanced the order in between.
  const captured = stubCancel({ order: makeOrder(), updateCount: 0 });

  await assertRejectsWith(
    cancelPublicOrderByTrackingToken(TOKEN),
    409,
    "This order can no longer be cancelled.",
  );
  assert.equal(captured.updateMany.length, 1, "the atomic guard was attempted");
  assert.equal(captured.tableUpdates.length, 0, "table must not be released");
  assert.equal(captured.notifications.length, 0, "no notification on refusal");
});

// ── Token security ───────────────────────────────────────────────────────────

test("malformed token: generic 404 with no database lookup", async () => {
  const captured = stubCancel({ order: makeOrder() });

  await assertRejectsWith(
    cancelPublicOrderByTrackingToken("short"),
    404,
    ORDER_TRACKING_NOT_FOUND_MESSAGE,
  );
  assert.equal(captured.findUnique.length, 0);
  assert.equal(captured.updateMany.length, 0);
});

test("unknown (well-formed) token: same generic 404", async () => {
  const captured = stubCancel({ order: null });

  await assertRejectsWith(
    cancelPublicOrderByTrackingToken(TOKEN),
    404,
    ORDER_TRACKING_NOT_FOUND_MESSAGE,
  );
  assert.equal(captured.updateMany.length, 0);
});

test("bearer scoping: a token cancels only its own order, in its own restaurant", async () => {
  const otherOrder = makeOrder({
    id: "order-99",
    restaurantId: "rest-2",
    tableId: "t9",
    number: 3,
    table: { number: 9 },
  });
  const captured = stubCancel({ order: otherOrder });

  const result = await cancelPublicOrderByTrackingToken(TOKEN);

  assert.equal(result.number, 3);
  assert.deepEqual(captured.updateMany[0].where, { id: "order-99", status: "New" });
  assert.deepEqual(captured.tableUpdates[0].where, { id: "t9", restaurantId: "rest-2" });
  assert.equal(captured.notifications[0].restaurantId, "rest-2");
});

// ── Handler ──────────────────────────────────────────────────────────────────

function invokeCancel(body) {
  return new Promise((resolve) => {
    const res = {
      statusCode: undefined,
      body: undefined,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; return this; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; resolve({ res: this, error: null }); return this; },
    };
    cancelPublicOrderHandler({ body }, res, (err) => resolve({ res, error: err ?? null }));
  });
}

test("handler: valid New cancellation -> 200 envelope with Cancelled order", async () => {
  stubCancel({ order: makeOrder() });

  const { res, error } = await invokeCancel({ token: TOKEN });

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.message, "Order cancelled successfully");
  assert.equal(res.body.data.status, "Cancelled");
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("handler: malformed token -> generic 404 (same as tracking)", async () => {
  stubCancel({ order: makeOrder() });

  const { res, error } = await invokeCancel({ token: "nope" });

  assert.equal(res.statusCode, undefined);
  assert.equal(error?.status, 404);
  assert.equal(error?.message, ORDER_TRACKING_NOT_FOUND_MESSAGE);
});
