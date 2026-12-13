import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import "dotenv/config";

/**
 * E2E tests for login-free customer order tracking.
 *
 * These run against a *live* backend (http://localhost:3001) and the real
 * PostgreSQL database. Start the backend first:
 *
 *   npm run dev          (in backend/)
 *
 * Then:
 *
 *   node --test test/order-tracking.test.mjs
 *
 * The suite seeds isolated `trk%`-prefixed owners/restaurants/tables/items and
 * wipes them (plus any leftover rows from a crashed run) before and after, so
 * it never disturbs real data and is safe to re-run.
 *
 * Rate-limit note: public order placement is throttled to 5 attempts per QR
 * token per minute, and the tracking endpoint to 30 per IP per minute. Each
 * order-creating check uses its own table/token, and the suite keeps its total
 * public request count modest.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";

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
  process.env.TEST_HEALTH_URL ?? "http://localhost:3001/health";
const SECRET = process.env.JWT_SECRET;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

const f = {
  suffix: "",
  userId: null,
  email: null,
  restaurantId: null,
  restaurantIdB: null,
  userIdB: null,
  emailB: null,
  tokens: {},
  items: {},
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
  return { status: res.status, json, headers: res.headers };
}

function jwtFor(userId, email) {
  return jwt.sign(
    { id: userId, name: "Trk Test", email, role: "OWNER" },
    SECRET,
    { expiresIn: "5m" },
  );
}

/** Call the tracking endpoint with a raw token. */
function track(token) {
  return api("POST", "/public/orders/track", { body: { token } });
}

async function seed() {
  await client.connect();
  const suffix = Date.now().toString(36);
  f.suffix = suffix;

  const user = await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'Trk A',$2,'x','OWNER', now()) RETURNING id",
    ["trkuserA_" + suffix, `ta${suffix}@test.local`],
  );
  f.userId = user.rows[0].id;
  f.email = `ta${suffix}@test.local`;

  const rest = await client.query(
    "INSERT INTO restaurants (id, \"ownerId\", name, slug, \"updatedAt\") VALUES ($1,$2,$3,$4, now()) RETURNING id",
    ["trkrestA_" + suffix, f.userId, "Trk A", "trka-" + suffix],
  );
  f.restaurantId = rest.rows[0].id;

  // Second tenant, only used for the cross-tenant idempotency check.
  const userB = await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'Trk B',$2,'x','OWNER', now()) RETURNING id",
    ["trkuserB_" + suffix, `tb${suffix}@test.local`],
  );
  f.userIdB = userB.rows[0].id;
  f.emailB = `tb${suffix}@test.local`;
  const restB = await client.query(
    "INSERT INTO restaurants (id, \"ownerId\", name, slug, \"updatedAt\") VALUES ($1,$2,$3,$4, now()) RETURNING id",
    ["trkrestB_" + suffix, f.userIdB, "Trk B", "trkb-" + suffix],
  );
  f.restaurantIdB = restB.rows[0].id;

  async function createTable(restaurantId, name, number) {
    const token = `trk-qr-${name}-${suffix}`;
    await client.query(
      'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", "updatedAt") VALUES ($1,$2,$3,4,$4, now())',
      ["trktable_" + name + "_" + suffix, restaurantId, number, token],
    );
    f.tokens[name] = token;
    return token;
  }

  await createTable(f.restaurantId, "main", 4);
  await createTable(f.restaurantId, "idem", 5);
  await createTable(f.restaurantId, "xtenant", 6);
  await createTable(f.restaurantIdB, "xtenantB", 1);

  const item = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Tracking Dish','Food',100,true, now()) RETURNING id",
    ["trkitemA_" + suffix, f.restaurantId],
  );
  f.items.available = item.rows[0].id;

  const itemB = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Foreign Tracking Dish','Food',75,true, now()) RETURNING id",
    ["trkitemB_" + suffix, f.restaurantIdB],
  );
  f.items.foreign = itemB.rows[0].id;
}

async function cleanUp() {
  try {
    for (const restaurantId of [f.restaurantId, f.restaurantIdB]) {
      if (!restaurantId) continue;
      await client
        .query(
          "DELETE FROM order_items WHERE \"orderId\" IN (SELECT id FROM orders WHERE \"restaurantId\"=$1)",
          [restaurantId],
        )
        .catch(() => {});
      await client
        .query("DELETE FROM orders WHERE \"restaurantId\"=$1", [restaurantId])
        .catch(() => {});
      await client
        .query("DELETE FROM menu_items WHERE \"restaurantId\"=$1", [restaurantId])
        .catch(() => {});
      await client
        .query("DELETE FROM tables WHERE \"restaurantId\"=$1", [restaurantId])
        .catch(() => {});
      await client
        .query("DELETE FROM notifications WHERE \"restaurantId\"=$1", [restaurantId])
        .catch(() => {});
      await client
        .query("DELETE FROM restaurants WHERE id=$1", [restaurantId])
        .catch(() => {});
    }
    if (f.userId) await client.query("DELETE FROM users WHERE id=$1", [f.userId]).catch(() => {});
    if (f.userIdB) await client.query("DELETE FROM users WHERE id=$1", [f.userIdB]).catch(() => {});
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
  assert.ok(SECRET, "JWT_SECRET must be set in .env for the status-transition tests.");

  // Best-effort wipe of rows left over from a crashed previous run.
  const preClean = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await preClean.connect();
  for (const t of ["order_items", "orders", "menu_items", "tables", "notifications"]) {
    await preClean
      .query(`DELETE FROM ${t} WHERE "restaurantId" LIKE 'trkrest%'`)
      .catch(() => {});
  }
  await preClean.query("DELETE FROM restaurants WHERE id LIKE 'trkrest%'").catch(() => {});
  await preClean.query("DELETE FROM users WHERE id LIKE 'trkuser%'").catch(() => {});
  await preClean.end();

  await seed();
});

test.after(async () => {
  await cleanUp();
});

/** Place an order on a table and return the parsed create response. */
async function placeOrder(tableName, { orderKey, itemId, quantity = 1 } = {}) {
  const body = {
    items: [{ menuItemId: itemId ?? f.items.available, quantity }],
  };
  if (orderKey) body.orderKey = orderKey;
  const res = await api("POST", `/public/qr/${f.tokens[tableName]}/orders`, { body });
  return res;
}

// ── 1. Creation returns a tracking token and stores only its hash ─────────
test("public order creation returns a tracking token and stores only its hash", async () => {
  const res = await placeOrder("main", { quantity: 2 });
  assert.equal(res.status, 201, "expected 201 for a valid public order");

  const order = res.json.data;
  assert.equal(typeof order.trackingToken, "string", "response must include a raw token");
  // 32 random bytes base64url-encoded → exactly 43 characters.
  assert.match(order.trackingToken, /^[A-Za-z0-9_-]{43}$/, "token must be 43-char base64url");
  assert.equal(order.tableNumber, 4);
  assert.equal(order.status, "New");

  const row = await client.query(
    'SELECT * FROM orders WHERE "restaurantId"=$1 AND number=$2',
    [f.restaurantId, order.number],
  );
  assert.equal(row.rows.length, 1, "order should be persisted");
  const stored = row.rows[0];
  assert.equal(typeof stored.trackingTokenHash, "string");
  assert.match(stored.trackingTokenHash, /^[0-9a-f]{64}$/, "stored hash must be 64-char hex");
  assert.notEqual(stored.trackingTokenHash, order.trackingToken, "raw token must never be stored");
  assert.ok(
    !JSON.stringify(stored).includes(order.trackingToken),
    "the raw token must not appear anywhere in the persisted row",
  );
});

// ── 2. Valid token retrieves safe tracking data only ──────────────────────
test("a valid token returns only public-safe tracking data", async () => {
  const created = await placeOrder("main", { quantity: 1 });
  assert.equal(created.status, 201);
  const token = created.json.data.trackingToken;
  const orderNumber = created.json.data.number;

  const res = await track(token);
  assert.equal(res.status, 200, "valid token should return 200");
  const data = res.json.data;

  assert.equal(data.number, orderNumber);
  assert.equal(data.status, "New");
  assert.equal(data.tableNumber, 4);
  assert.equal(typeof data.placedAt, "string");
  assert.ok(!Number.isNaN(Date.parse(data.placedAt)), "placedAt must be a valid timestamp");
  assert.equal(data.subtotal, 100);
  assert.equal(data.tax, 0);
  assert.equal(data.discount, 0);
  assert.equal(data.total, 100);
  assert.ok(Array.isArray(data.items) && data.items.length === 1);
  assert.equal(data.items[0].name, "Tracking Dish");
  assert.equal(data.items[0].quantity, 1);
  assert.equal(data.items[0].price, 100);

  // Internal identifiers, credentials, and payment internals must be absent.
  for (const leaked of [
    "id",
    "restaurantId",
    "tableId",
    "orderKey",
    "trackingToken",
    "trackingTokenHash",
    "paymentMethod",
    "paymentStatus",
    "notes",
    "completedAt",
  ]) {
    assert.equal(data[leaked], undefined, `tracking response must not expose ${leaked}`);
  }

  assert.equal(
    res.headers.get("cache-control"),
    "no-store",
    "tracking responses must not be cached",
  );
});

// ── 3. Malformed and unknown tokens share one generic 404 ─────────────────
test("malformed and unknown tokens both return the same generic 404", async () => {
  const malformed = await track("not-a-valid-token");
  assert.equal(malformed.status, 404, "malformed token should 404");

  const unknownFormat = await track("A".repeat(43)); // valid shape, unknown value
  assert.equal(unknownFormat.status, 404, "unknown token should 404");

  const missing = await api("POST", "/public/orders/track", { body: {} });
  assert.equal(missing.status, 404, "missing token should 404");

  assert.equal(
    malformed.json.message,
    unknownFormat.json.message,
    "malformed and unknown tokens must return an identical message",
  );
  assert.equal(
    missing.json.message,
    unknownFormat.json.message,
    "missing and unknown tokens must return an identical message",
  );
  for (const res of [malformed, unknownFormat, missing]) {
    assert.equal(res.json.data, undefined, "an invalid token must not return order data");
  }
});

// ── 4. Status transitions are reflected in tracking ───────────────────────
test("status changes are reflected in tracking responses through Completed", async () => {
  const created = await placeOrder("main", { quantity: 1 });
  assert.equal(created.status, 201);
  const token = created.json.data.trackingToken;
  const orderNumber = created.json.data.number;

  const dbOrder = await client.query(
    'SELECT id FROM orders WHERE "restaurantId"=$1 AND number=$2',
    [f.restaurantId, orderNumber],
  );
  assert.equal(dbOrder.rows.length, 1);
  const orderId = dbOrder.rows[0].id;
  const auth = jwtFor(f.userId, f.email);

  for (const status of ["Preparing", "Ready", "Served", "Completed"]) {
    const update = await api("PATCH", `/orders/${orderId}/status`, {
      body: { status },
      auth,
    });
    assert.equal(update.status, 200, `expected 200 moving to ${status}`);

    const tracked = await track(token);
    assert.equal(tracked.status, 200, `tracking should still work at ${status}`);
    assert.equal(tracked.json.data.status, status, `tracking should report ${status}`);
    assert.equal(tracked.json.data.number, orderNumber);
  }
});

test("a cancelled order is reported as Cancelled", async () => {
  const created = await placeOrder("main", { quantity: 1 });
  assert.equal(created.status, 201);
  const token = created.json.data.trackingToken;
  const orderNumber = created.json.data.number;

  const dbOrder = await client.query(
    'SELECT id FROM orders WHERE "restaurantId"=$1 AND number=$2',
    [f.restaurantId, orderNumber],
  );
  const orderId = dbOrder.rows[0].id;

  const update = await api("PATCH", `/orders/${orderId}/status`, {
    body: { status: "Cancelled" },
    auth: jwtFor(f.userId, f.email),
  });
  assert.equal(update.status, 200, "expected 200 cancelling a New order");

  const tracked = await track(token);
  assert.equal(tracked.status, 200);
  assert.equal(tracked.json.data.status, "Cancelled");
});

// ── 5. Idempotent retry: same order, fresh token, old token invalidated ───
test("an idempotent retry returns the same order and rotates the tracking token", async () => {
  const key = "trk-idem-" + Date.now().toString(36);
  const body = {
    items: [{ menuItemId: f.items.available, quantity: 1 }],
    orderKey: key,
  };

  const first = await api("POST", `/public/qr/${f.tokens.idem}/orders`, { body });
  const second = await api("POST", `/public/qr/${f.tokens.idem}/orders`, { body });

  assert.equal(first.status, 201, "first attempt should create the order");
  assert.equal(second.status, 201, "retry should resolve to the existing order");
  assert.equal(
    second.json.data.number,
    first.json.data.number,
    "a retry must return the same order number",
  );

  const oldToken = first.json.data.trackingToken;
  const freshToken = second.json.data.trackingToken;
  assert.notEqual(oldToken, freshToken, "retry must rotate the tracking token");

  const rows = await client.query(
    'SELECT id, "trackingTokenHash" FROM orders WHERE "orderKey"=$1',
    [key],
  );
  assert.equal(rows.rows.length, 1, "exactly one order row should exist for the key");

  // The fresh token works and points at the same order.
  const fresh = await track(freshToken);
  assert.equal(fresh.status, 200, "fresh retry token should work");
  assert.equal(fresh.json.data.number, first.json.data.number);

  // The previously issued link is superseded by rotation.
  const old = await track(oldToken);
  assert.equal(old.status, 404, "the pre-rotation token must stop working");
});

// ── 6. Cross-tenant idempotency never exposes another tenant's order ──────
test("a cross-tenant orderKey collision never reveals another restaurant's order", async () => {
  const key = "trk-xtenant-" + Date.now().toString(36);

  const a = await api("POST", `/public/qr/${f.tokens.xtenant}/orders`, {
    body: {
      items: [{ menuItemId: f.items.available, quantity: 1 }],
      orderKey: key,
    },
  });
  assert.equal(a.status, 201, "restaurant A should create the order");

  const b = await api("POST", `/public/qr/${f.tokens.xtenantB}/orders`, {
    body: {
      items: [{ menuItemId: f.items.foreign, quantity: 1 }],
      orderKey: key,
    },
  });
  assert.ok(
    b.status === 409 || b.status === 400,
    "cross-tenant key reuse must not succeed, got " + b.status,
  );
  assert.equal(
    b.json?.data,
    undefined,
    "cross-tenant key reuse must not return another restaurant's order",
  );

  // A's own tracking link still resolves to A's order.
  const tracked = await track(a.json.data.trackingToken);
  assert.equal(tracked.status, 200);
  assert.equal(tracked.json.data.number, a.json.data.number);
});
