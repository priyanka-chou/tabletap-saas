import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { io as socketIo } from "socket.io-client";
import "dotenv/config";

/**
 * E2E tests for the Socket.IO order-event layer.
 *
 * These run against a *live* backend (http://localhost:3101) and the real
 * PostgreSQL database. Start the backend first:
 *
 *   npm run dev          (in backend/)
 *
 * Then:
 *
 *   node --test test/order-events.test.mjs
 *
 * They seed isolated owner/restaurant/table/menu data, open authenticated
 * socket.io-client connections as the two restaurant owners, and trigger
 * order creation + status updates over the public REST endpoints. Each
 * check verifies that the right event reaches the right restaurant's room
 * (and only that one).
 *
 * Rate-limit note: the public order endpoint is throttled to 5 attempts per
 * QR token per minute (see app.ts). Each functional check gets its own
 * table + token so a rate-limit hit on one token can never affect another
 * test.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";

/* Test-isolation safety guard: refuse to run against anything but the
 * disposable test DB (tabletap_test_audit) via the test backend (:3101).
 * The runner supplies DATABASE_URL / TEST_API_URL in the environment;
 * dotenv does not override already-set env vars. Aborts before any
 * DB connection/mutation if either target is wrong. */
{
  const __db = (() => {
    try { return new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ""); }
    catch { return ""; }
  })();
  if (__db !== "tabletap_test_audit" || !API.includes(":3101")) {
    throw new Error(
      `Refusing unsafe test target: DATABASE_URL db="${__db}" (want tabletap_test_audit), API="${API}" (want port 3101). Aborting before any DB mutation.`
    );
  }
}
const HEALTH_URL =
  process.env.TEST_HEALTH_URL ?? "http://localhost:3101/health";
const SOCKET_HOST =
  process.env.SOCKET_HOST ?? "http://localhost:3101";

/* Same refusal for the health/socket targets: never silently fall back to
 * the development backend (:3001). */
if (!HEALTH_URL.includes(":3101") || !SOCKET_HOST.includes(":3101")) {
  throw new Error(
    `Refusing unsafe test target: HEALTH_URL="${HEALTH_URL}", SOCKET_HOST="${SOCKET_HOST}" (want port 3101). Aborting before any DB mutation.`
  );
}
const SECRET = process.env.JWT_SECRET;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

/** Per-test seed data. */
const f = {
  suffix: "",
  // Restaurant A (primary)
  userId: null,
  userIdB: null,
  emailA: null,
  emailB: null,
  restaurantId: null,
  restaurantIdB: null,
  tokens: {},
  tableIds: [],
  items: {},
  orders: {
    newOrder: null, // orderId for the status-update tests (restaurant A)
  },
};

async function api(method, path, { body, auth } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const res = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json };
}

function jwtFor(userId, email) {
  return jwt.sign(
    { id: userId, name: "Sock Test", email: email ?? "s@t.local", role: "OWNER" },
    SECRET,
    { expiresIn: "5m" },
  );
}

async function connectSocket(token, ms = 8000) {
  const socket = socketIo(SOCKET_HOST, {
    transports: ["websocket"],
    extraHeaders: { Authorization: `Bearer ${token}` },
  });
  const result = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.close();
      resolve({ ok: false, error: "timeout", socket: null });
    }, ms);
    socket.on("connect", () => {
      clearTimeout(timer);
      resolve({ ok: true, socket });
    });
    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      resolve({ ok: false, error: err.message, socket: null });
    });
  });
  if (!result.ok) {
    // Socket that failed to connect has been closed already.
  }
  return result;
}

/**
 * Collect events of a given name from a socket, and resolve after `ms` of
 * settling. The socket is closed when the promise resolves so we don't
 * leak connections across tests.
 */
function collectEvents(socket, eventName, ms = 4000) {
  const seen = new Map();
  socket.on(eventName, (payload) => {
    const key =
      payload.orderId ?? (eventName === "order:new" ? `new:${Math.random()}` : "unknown");
    seen.set(key, payload);
  });
  return new Promise((resolve) => {
    setTimeout(() => {
      socket.close();
      resolve(Array.from(seen.values()));
    }, ms);
  });
}

async function seed() {
  await client.connect();
  const suffix = Date.now().toString(36);
  f.suffix = suffix;

  // Restaurant A owner + restaurant + tables + items.
  const user = await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'Evt A',$2,'x','OWNER', now()) RETURNING id",
    ["evtuserA_" + suffix, `ea${suffix}@test.local`],
  );
  f.userId = user.rows[0].id;
  f.emailA = `ea${suffix}@test.local`;
  const restA = await client.query(
    "INSERT INTO restaurants (id, \"ownerId\", name, slug, \"updatedAt\") VALUES ($1,$2,$3,$4, now()) RETURNING id",
    ["evtrestA_" + suffix, f.userId, "Evt A", "evta-" + suffix],
  );
  f.restaurantId = restA.rows[0].id;

  // Restaurant B owner + restaurant (no tables needed; used for the
  // isolation check only).
  const userB = await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'Evt B',$2,'x','OWNER', now()) RETURNING id",
    ["evtuserB_" + suffix, `eb${suffix}@test.local`],
  );
  f.userIdB = userB.rows[0].id;
  f.emailB = `eb${suffix}@test.local`;
  const restB = await client.query(
    "INSERT INTO restaurants (id, \"ownerId\", name, slug, \"updatedAt\") VALUES ($1,$2,$3,$4, now()) RETURNING id",
    ["evtrestB_" + suffix, f.userIdB, "Evt B", "evtb-" + suffix],
  );
  f.restaurantIdB = restB.rows[0].id;

  /**
   * Create a table with a deterministic, unique QR token and remember it.
   * Each functional test uses its own table/token, so a rate-limit hit on
   * one token can never affect another.
   */
  async function createTable(name, number) {
    const token = `evt-${name}-${suffix}`;
    await client.query(
      'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", "updatedAt") VALUES ($1,$2,$3,4,$4, now())',
      ["evttable_" + name + "_" + suffix, f.restaurantId, number, token],
    );
    f.tokens[name] = token;
  }
  await createTable("evt", 1);

  // One available menu item for the order.
  const avail = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Evt Dish','Food',100,true, now()) RETURNING id",
    ["evtitem_" + suffix, f.restaurantId],
  );
  f.items.available = avail.rows[0].id;
}

async function cleanUp() {
  try {
    if (f.restaurantId) {
      await client.query(
        "DELETE FROM order_items WHERE \"orderId\" IN (SELECT id FROM orders WHERE \"restaurantId\"=$1)",
        [f.restaurantId],
      ).catch(() => {});
      await client.query("DELETE FROM orders WHERE \"restaurantId\"=$1", [f.restaurantId]).catch(() => {});
      await client.query("DELETE FROM menu_items WHERE \"restaurantId\"=$1", [f.restaurantId]);
      await client.query("DELETE FROM tables WHERE \"restaurantId\"=$1", [f.restaurantId]);
      await client.query("DELETE FROM restaurants WHERE id=$1", [f.restaurantId]);
    }
    if (f.restaurantIdB) {
      await client.query("DELETE FROM restaurants WHERE id=$1", [f.restaurantIdB]).catch(() => {});
    }
    if (f.userId) await client.query("DELETE FROM users WHERE id=$1", [f.userId]);
    if (f.userIdB) await client.query("DELETE FROM users WHERE id=$1", [f.userIdB]);
  } finally {
    await client.end();
  }
}

test.before(async () => {
  const health = await fetch(HEALTH_URL).catch(() => null);
  assert.ok(
    health && health.status === 200,
    "Backend is not reachable at " + HEALTH_URL + " — start it with `npm run dev` first.",
  );
  assert.ok(
    SECRET,
    "JWT_SECRET must be set in .env for the socket auth tests.",
  );

  // Best-effort wipe of any leftover `evt%`-prefixed rows from a previous
  // crashed run so this suite is idempotent. Uses a separate client so it
  // does not conflict with the long-lived `client` used by `seed`/`cleanUp`.
  const preClean = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await preClean.connect();
  for (const t of ["order_items", "orders", "menu_items", "tables"]) {
    await preClean.query(`DELETE FROM ${t} WHERE "restaurantId" LIKE 'evtrest%'`).catch(() => {});
  }
  await preClean.query("DELETE FROM restaurants WHERE id LIKE 'evtrest%'").catch(() => {});
  await preClean.query("DELETE FROM users WHERE id LIKE 'evtuser%'").catch(() => {});
  await preClean.end();

  await seed();
});

test.after(async () => {
  await cleanUp();
});

/** Connect the two owner sockets, used by tests that need both sides. */
async function openSockets() {
  const tokenA = jwtFor(f.userId, f.emailA);
  const tokenB = jwtFor(f.userIdB, f.emailB);
  const rA = await connectSocket(tokenA);
  const rB = await connectSocket(tokenB);
  assert.ok(rA.ok, "owner A socket should connect: " + rA.error);
  assert.ok(rB.ok, "owner B socket should connect: " + rB.error);
  return { rA, rB };
}

// ── 1. Successful public order creation emits order:new ────────────────
test("a successful public order emits order:new to the owner's room", async () => {
  const { rA } = await openSockets();

  // Start collecting on the owner socket before the REST call so we don't
  // miss the event (it fires in parallel with the HTTP 201 response).
  const collecting = collectEvents(rA.socket, "order:new", 4000);

  const res = await api("POST", `/public/qr/${f.tokens.evt}/orders`, {
    body: { items: [{ menuItemId: f.items.available, quantity: 2 }] },
  });
  assert.equal(res.status, 201, "expected 201 for a valid order");
  // The public response is a minimal DTO without the internal order id.
  // Look the row up by the tenant-scoped, human-readable order number so
  // the socket assertions can still compare against the true id.
  const created = await client.query(
    'SELECT id FROM orders WHERE "restaurantId"=$1 AND number=$2',
    [f.restaurantId, res.json.data.number],
  );
  assert.equal(created.rows.length, 1, "created order should exist in the DB");
  f.orders.newOrder = created.rows[0].id;

  const events = await collecting;
  assert.equal(
    events.length,
    1,
    "expected exactly one order:new event, got: " + JSON.stringify(events),
  );
  assert.equal(events[0].id, f.orders.newOrder, "event payload should carry the new order id");
  assert.equal(events[0].status, "New");
  assert.equal(
    events[0].table?.number,
    1,
    "event payload should carry the correct table number",
  );
  assert.ok(Array.isArray(events[0].items), "event payload should include items");
  assert.equal(events[0].items.length, 1);
});

// ── 2. Failed order creation does NOT emit order:new ───────────────────
test("a failed public order does not emit order:new", async () => {
  const { rA } = await openSockets();

  // Collect order:new while triggering a failing request. A quantity of 0
  // is rejected by the validator → 400, and the service throws before the
  // transaction, so no event should fire.
  const collecting = collectEvents(rA.socket, "order:new", 4000);
  const res = await api("POST", `/public/qr/${f.tokens.evt}/orders`, {
    body: { items: [{ menuItemId: f.items.available, quantity: 0 }] },
  });
  assert.equal(res.status, 400, "expected 400 for an invalid order");
  const events = await collecting;
  assert.equal(
    events.length,
    0,
    "a failed order creation must not emit order:new, got: " + JSON.stringify(events),
  );
});

// ── 3. Successful status update emits order:status ─────────────────────
test("a successful status update emits order:status", async () => {
  const { rA } = await openSockets();
  const collecting = collectEvents(rA.socket, "order:status", 4000);

  // Advance the order we created in test 1: New → Preparing. The PATCH
  // endpoint is owner-scoped, so we pass owner A's JWT.
  const authA = jwtFor(f.userId, f.emailA);
  const res = await api(
    "PATCH",
    `/orders/${f.orders.newOrder}/status`,
    { body: { status: "Preparing" }, auth: authA },
  );
  assert.equal(res.status, 200, "expected 200 for a valid status move");

  const events = await collecting;
  assert.equal(
    events.length,
    1,
    "expected exactly one order:status event, got: " + JSON.stringify(events),
  );
  assert.equal(events[0].orderId, f.orders.newOrder);
  assert.equal(events[0].status, "Preparing");
});

// ── 4. Invalid status transition does NOT emit order:status ────────────
test("an invalid status transition does not emit order:status", async () => {
  const { rA } = await openSockets();
  const collecting = collectEvents(rA.socket, "order:status", 4000);

  // Preparing → New is backwards; assertValidTransition throws 400.
  const authA = jwtFor(f.userId, f.emailA);
  const res = await api(
    "PATCH",
    `/orders/${f.orders.newOrder}/status`,
    { body: { status: "New" }, auth: authA },
  );
  assert.equal(res.status, 400, "expected 400 for an invalid transition");
  const events = await collecting;
  assert.equal(
    events.length,
    0,
    "an invalid transition must not emit order:status, got: " + JSON.stringify(events),
  );
});

// ── 5. Restaurant isolation ────────────────────────────────────────────
test("restaurant A receives its own event; restaurant B does not", async () => {
  const { rA, rB } = await openSockets();

  // Collect on both sides in parallel.
  const collectingA = collectEvents(rA.socket, "order:new", 4000);
  const collectingB = collectEvents(rB.socket, "order:new", 4000);

  const res = await api("POST", `/public/qr/${f.tokens.evt}/orders`, {
    body: { items: [{ menuItemId: f.items.available, quantity: 1 }] },
  });
  assert.equal(res.status, 201, "expected 201 for a valid order on restaurant A's table");

  const eventsA = await collectingA;
  const eventsB = await collectingB;
  assert.equal(
    eventsA.length,
    1,
    "restaurant A should receive exactly one order:new, got: " + JSON.stringify(eventsA),
  );
  assert.equal(
    eventsB.length,
    0,
    "restaurant B must not receive restaurant A's order:new, got: " + JSON.stringify(eventsB),
  );
});

// ── 6. Rejection: a New order can be cancelled and emits order:status ─────

test("a New order can be rejected (cancelled) and emits order:status", async () => {
  const { rA } = await openSockets();

  // Place a fresh order on restaurant A's table.
  const res = await api("POST", `/public/qr/${f.tokens.evt}/orders`, {
    body: { items: [{ menuItemId: f.items.available, quantity: 1 }] },
  });
  assert.equal(res.status, 201, "expected 201 for a valid order");
  const created = await client.query(
    'SELECT id FROM orders WHERE "restaurantId"=$1 AND number=$2',
    [f.restaurantId, res.json.data.number],
  );
  assert.equal(created.rows.length, 1, "created order should exist in the DB");
  const orderId = created.rows[0].id;

  const collecting = collectEvents(rA.socket, "order:status", 4000);

  const authA = jwtFor(f.userId, f.emailA);
  const patch = await api("PATCH", `/orders/${orderId}/status`, {
    body: { status: "Cancelled" },
    auth: authA,
  });
  assert.equal(
    patch.status,
    200,
    "expected 200 for rejecting a New order",
  );

  const events = await collecting;
  assert.equal(
    events.length,
    1,
    "expected exactly one order:status event, got: " + JSON.stringify(events),
  );
  assert.equal(events[0].orderId, orderId);
  assert.equal(events[0].status, "Cancelled");
});

// ── 7. Cancellation is blocked from a terminal Completed status ───────────

test("cancelling a Completed order is rejected and emits nothing", async () => {
  const { rA } = await openSockets();

  // Insert a Completed order directly so we can test the terminal-state rule
  // without walking through every forward status step.
  const termId = "ordterm-" + f.suffix;
  await client.query(
    `INSERT INTO orders
       (id, "restaurantId", number, status, subtotal, tax, discount, total, "orderKey", "placedAt")
     VALUES ($1,$2,$3,'Completed',0,0,0,0,$4, now())`,
    [termId, f.restaurantId, 900, "termkey-" + f.suffix],
  );

  const collecting = collectEvents(rA.socket, "order:status", 4000);

  const authA = jwtFor(f.userId, f.emailA);
  const patch = await api("PATCH", `/orders/${termId}/status`, {
    body: { status: "Cancelled" },
    auth: authA,
  });
  assert.equal(
    patch.status,
    400,
    "expected 400 for cancelling a terminal Completed order",
  );

  const events = await collecting;
  assert.equal(
    events.length,
    0,
    "a blocked transition must not emit order:status, got: " +
      JSON.stringify(events),
  );
});
