import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import "dotenv/config";

/**
 * E2E tests for the hardened public customer-order endpoint.
 *
 * These run against a *live* backend (http://localhost:3001) and the real
 * PostgreSQL database. Start the backend first:
 *
 *   npm run dev          (in backend/)
 *
 * Then:
 *
 *   node --test test/public-order.test.mjs
 *
 * They create isolated test data (a restaurant, tables, menu items, owners)
 * and clean up in `test.after`, so they are safe to re-run.
 *
 * Rate-limit note: the public order endpoint is throttled to 5 attempts per
 * QR token per minute (see app.ts). Each functional check therefore gets
 * its own table + token so a rate-limit hit on one token can never affect
 * another test.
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
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

/** Test-scoped data created before the suite and torn down after. */
const created = {
  userId: null,
  userId2: null,
  restaurantId: null,
  foreignRestaurantId: null,
  tableIds: [],
  tokens: {},
  items: {},
};

async function api(method, path, { body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON (e.g. a plain-string 429 body) */
  }
  return { status: res.status, json };
}

/**
 * Seed an isolated owner + restaurant + tables + menu items, each with a
 * random suffix so re-runs never collide.
 */
async function seed() {
  await client.connect();
  const suffix = Date.now();

  const user = await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now()) RETURNING id",
    ["testuser_" + suffix, "Hardening Test", `hardening${suffix}@test.local`],
  );
  created.userId = user.rows[0].id;

  const rest = await client.query(
    "INSERT INTO restaurants (id, \"ownerId\", name, slug, \"updatedAt\") VALUES ($1,$2,$3,$4, now()) RETURNING id",
    ["testrest_" + suffix, created.userId, "Hardening Test Rest " + suffix, "hardening_" + suffix],
  );
  created.restaurantId = rest.rows[0].id;

  /**
   * Create a table with a deterministic, unique QR token and remember it.
   * Every functional test uses its own table/token, so a rate-limit hit on
   * one token can never affect another.
   *
   * The `orderKey` column on the orders table is NOT NULL + UNIQUE, so
   * any test that creates an order must supply a random 32-hex-char key.
   * The public-order endpoint mints one automatically when the caller
   * does not, so these seeds don't need to set it — but we do set it
   * here to keep the column non-null from the very first row.
   */
  async function createTable(name, number) {
    const token = `e2e-${name}-${suffix}`;
    const table = await client.query(
      'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", "updatedAt") VALUES ($1,$2,$3,4,$4, now()) RETURNING id',
      ["testtable_" + name + "_" + suffix, created.restaurantId, number, token],
    );
    created.tableIds.push(table.rows[0].id);
    created.tokens[name] = token;
    return token;
  }

  await createTable("valid", 1);
  await createTable("qty", 2);
  await createTable("avail", 3);
  await createTable("burst", 4);
  await createTable("discount", 5);
  await createTable("key", 6);
  await createTable("idem", 7);

  // An available item the customer can order.
  const avail = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Available Dish','Food',100,true, now()) RETURNING id",
    ["testitem_avail_" + suffix, created.restaurantId],
  );
  created.items.available = avail.rows[0].id;

  // A disabled item that must be rejected at order time.
  const unavail = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Disabled Dish','Food',50,false, now()) RETURNING id",
    ["testitem_unavail_" + suffix, created.restaurantId],
  );
  created.items.unavailable = unavail.rows[0].id;

  // An available item for the burst orders (same restaurant, separate table).
  const burst = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Burst Dish','Food',10,true, now()) RETURNING id",
    ["testitem_burst_" + suffix, created.restaurantId],
  );
  created.items.burst = burst.rows[0].id;

  // A menu item belonging to a *different* owner/restaurant (ownership
  // check). A separate user is required because Restaurant.ownerId is unique.
  const rest2Owner = await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now()) RETURNING id",
    ["testuser2_" + suffix, "Hardening Test 2", `hardening2_${suffix}@test.local`],
  );
  created.userId2 = rest2Owner.rows[0].id;
  const rest2 = await client.query(
    "INSERT INTO restaurants (id, \"ownerId\", name, slug, \"updatedAt\") VALUES ($1,$2,$3,$4, now()) RETURNING id",
    ["testrest2_" + suffix, created.userId2, "Other Rest " + suffix, "hardening2_" + suffix],
  );
  created.foreignRestaurantId = rest2.rows[0].id;
  const foreignItem = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Foreign Dish','Food',75,true, now()) RETURNING id",
    ["testitem_foreign_" + suffix, created.foreignRestaurantId],
  );
  created.items.foreign = foreignItem.rows[0].id;

  // A table on the other restaurant, used for the cross-tenant orderKey
  // isolation check.
  const foreignTableToken = `e2e-foreign-${suffix}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", "updatedAt") VALUES ($1,$2,$3,4,$4, now())',
    ["testtable_foreign_" + suffix, created.foreignRestaurantId, 1, foreignTableToken],
  );
  created.tokens.foreign = foreignTableToken;
}

async function cleanUp() {
  try {
    // Orders + items (any created during tests), owned items of both rests,
    // tables, restaurants, users.
    if (created.restaurantId) {
      await client.query(
        "DELETE FROM order_items WHERE \"orderId\" IN (SELECT id FROM orders WHERE \"restaurantId\"=$1)",
        [created.restaurantId],
      ).catch(() => {});
      await client.query("DELETE FROM orders WHERE \"restaurantId\"=$1", [created.restaurantId]);
    }
    if (created.foreignRestaurantId) {
      await client.query(
        "DELETE FROM order_items WHERE \"orderId\" IN (SELECT id FROM orders WHERE \"restaurantId\"=$1)",
        [created.foreignRestaurantId],
      ).catch(() => {});
      await client.query("DELETE FROM orders WHERE \"restaurantId\"=$1", [created.foreignRestaurantId]).catch(() => {});
      await client.query("DELETE FROM menu_items WHERE \"restaurantId\"=$1", [created.foreignRestaurantId]);
      await client.query("DELETE FROM tables WHERE \"restaurantId\"=$1", [created.foreignRestaurantId]);
      await client.query("DELETE FROM restaurants WHERE id=$1", [created.foreignRestaurantId]);
    }
    if (created.restaurantId) {
      await client.query("DELETE FROM menu_items WHERE \"restaurantId\"=$1", [created.restaurantId]);
      await client.query("DELETE FROM tables WHERE \"restaurantId\"=$1", [created.restaurantId]);
      await client.query("DELETE FROM restaurants WHERE id=$1", [created.restaurantId]);
    }
    if (created.userId) {
      await client.query("DELETE FROM users WHERE id=$1", [created.userId]);
    }
    if (created.userId2) {
      await client.query("DELETE FROM users WHERE id=$1", [created.userId2]);
    }
  } finally {
    await client.end();
  }
}

test.before(async () => {
  // Confirm the backend is up before seeding.
  const health = await fetch(HEALTH_URL).catch(() => null);
  assert.ok(
    health && health.status === 200,
    "Backend is not reachable at " + HEALTH_URL + " — start it with `npm run dev` first.",
  );
  await seed();
});

test.after(async () => {
  await cleanUp();
});

// ── 1. Valid available item → order succeeds, prices from DB ─────────────
test("a valid available item places an order with DB-sourced prices", async () => {
  const res = await api("POST", `/public/qr/${created.tokens.valid}/orders`, {
    body: {
      items: [{ menuItemId: created.items.available, quantity: 3 }],
      // A malicious client-supplied price/tax/total must be ignored.
      price: 1,
      tax: 0,
      total: 1,
    },
  });
  assert.equal(res.status, 201, "expected 201 for a valid order");
  const order = res.json.data;
  // Public-safe DTO: human-readable number/status/totals/items only.
  assert.equal(typeof order.number, "number", "order should have a number");
  assert.equal(order.status, "New");
  assert.equal(order.tableNumber, 1, "order should expose the resolved table number");
  // Price must be the DB price (100), not the client-supplied 1.
  assert.equal(order.subtotal, 100 * 3, "subtotal should use the DB item price");
  assert.equal(order.tax, 0, "no tax rate configured");
  assert.equal(order.discount, 0, "public orders never carry a discount");
  assert.equal(order.total, 300, "total must not be client-controlled");
  assert.ok(order.items?.length === 1, "order should include the item");
  assert.equal(order.items[0].name, "Available Dish");
  assert.equal(order.items[0].price, 100, "order item price must come from the DB");
  assert.equal(order.items[0].quantity, 3);

  // Internal / sensitive fields must not leak through the public endpoint.
  for (const leaked of [
    "id",
    "orderKey",
    "restaurantId",
    "tableId",
    "paymentMethod",
    "paymentStatus",
  ]) {
    assert.equal(
      order[leaked],
      undefined,
      `public response must not expose ${leaked}`,
    );
  }

  // The persisted row still belongs to the QR-resolved restaurant/table.
  const persisted = await client.query(
    'SELECT "restaurantId", "tableId" FROM orders WHERE "restaurantId"=$1 AND number=$2',
    [created.restaurantId, order.number],
  );
  assert.equal(persisted.rows.length, 1, "order should be persisted");
  assert.equal(persisted.rows[0].restaurantId, created.restaurantId);
  assert.equal(persisted.rows[0].tableId, created.tableIds[0]);
});

// ── 2. Quantity validation (own token) ─────────────────────────────────────
test("quantity 0 is rejected", async () => {
  const res = await api("POST", `/public/qr/${created.tokens.qty}/orders`, {
    body: { items: [{ menuItemId: created.items.available, quantity: 0 }] },
  });
  assert.equal(res.status, 400, "expected 400 for quantity 0");
});

test("negative quantity is rejected", async () => {
  const res = await api("POST", `/public/qr/${created.tokens.qty}/orders`, {
    body: { items: [{ menuItemId: created.items.available, quantity: -5 }] },
  });
  assert.equal(res.status, 400, "expected 400 for negative quantity");
});

test("non-integer quantity is rejected", async () => {
  const res = await api("POST", `/public/qr/${created.tokens.qty}/orders`, {
    body: { items: [{ menuItemId: created.items.available, quantity: 2.5 }] },
  });
  assert.equal(res.status, 400, "expected 400 for non-integer quantity");
});

test("quantity above the per-item cap is rejected", async () => {
  const res = await api("POST", `/public/qr/${created.tokens.qty}/orders`, {
    body: { items: [{ menuItemId: created.items.available, quantity: 21 }] },
  });
  assert.equal(res.status, 400, "expected 400 for quantity above the per-item cap");
});

test("total quantity above the order cap is rejected", async () => {
  // 6 lines at 20 each = 120 > 100 cap.
  const lines = Array.from({ length: 6 }, () => ({
    menuItemId: created.items.available,
    quantity: 20,
  }));
  const res = await api("POST", `/public/qr/${created.tokens.qty}/orders`, {
    body: { items: lines },
  });
  assert.equal(res.status, 400, "expected 400 when total quantity exceeds the cap");
});

// ── 3. Availability + ownership re-checks (own token) ─────────────────────
test("an unavailable menu item is rejected at order time", async () => {
  const res = await api("POST", `/public/qr/${created.tokens.avail}/orders`, {
    body: { items: [{ menuItemId: created.items.unavailable, quantity: 1 }] },
  });
  assert.equal(res.status, 400, "expected 400 for a disabled item");
});

test("a menu item from another restaurant is rejected", async () => {
  const res = await api("POST", `/public/qr/${created.tokens.avail}/orders`, {
    body: { items: [{ menuItemId: created.items.foreign, quantity: 1 }] },
  });
  // Not owned by this restaurant → 404 (not found in this restaurant).
  assert.equal(res.status, 404, "expected 404 for a foreign-restaurant item");
});

// ── 4. Rapid duplicate submission (rate limit) ────────────────────────────
//
// The public order endpoint is rate-limited to 5 attempts per QR token per
// minute, and each order carries a client-minted `orderKey` that the
// backend enforces uniquely. A *genuine* retry with the same key returns
// the already-created order (201) instead of 201 → 409 → …; the limiter
// still caps the total number of distinct order attempts.
test("rapid duplicate submissions are rate-limited", async () => {
  // The limiter allows 5 order attempts per table per minute, keyed on the
  // QR token. The burst table was just seeded, so its budget is fresh:
  // 12 requests with the SAME orderKey → the first 5 succeed (each
  // returning the same order), the rest are rejected with 429 inside the
  // same window.
  const suffix = Date.now().toString(36);
  const sharedKey = `e2e-burst-${suffix}`;
  const results = [];
  for (let i = 0; i < 12; i++) {
    const res = await api("POST", `/public/qr/${created.tokens.burst}/orders`, {
      body: {
        items: [{ menuItemId: created.items.burst, quantity: 1 }],
        orderKey: sharedKey,
      },
    });
    results.push(res.status);
  }
  const okCount = results.filter((s) => s === 201).length;
  const limitedCount = results.filter((s) => s === 429).length;
  assert.ok(
    limitedCount > 0,
    "expected at least one 429 from a rapid burst, got: " + JSON.stringify(results),
  );
  // Exactly the first 5 attempts of the fresh window succeed (and they
  // all return the same order, thanks to the shared orderKey).
  assert.equal(okCount, 5, "expected exactly 5 successful attempts, got: " + JSON.stringify(results));
  assert.ok(results.slice(0, 5).every((s) => s === 201), "first 5 should all be 201");
  assert.ok(results.slice(5).every((s) => s === 429), "attempts 6+ should all be 429");
});

// ── 5. Client-supplied discount is rejected ────────────────────────────────
test("a client-supplied discount is rejected (no free/zero-total order)", async () => {
  const res = await api("POST", `/public/qr/${created.tokens.discount}/orders`, {
    body: {
      items: [{ menuItemId: created.items.available, quantity: 1 }],
      discount: 1000000,
    },
  });
  assert.equal(res.status, 400, "expected 400 for a client-supplied discount");
  assert.equal(res.json?.data, undefined, "a rejected discount must not return an order");
});

test("a negative or fractional discount is rejected", async () => {
  const negative = await api("POST", `/public/qr/${created.tokens.discount}/orders`, {
    body: {
      items: [{ menuItemId: created.items.available, quantity: 1 }],
      discount: -10,
    },
  });
  assert.equal(negative.status, 400, "expected 400 for a negative discount");

  const fractional = await api("POST", `/public/qr/${created.tokens.discount}/orders`, {
    body: {
      items: [{ menuItemId: created.items.available, quantity: 1 }],
      discount: 1.5,
    },
  });
  assert.equal(fractional.status, 400, "expected 400 for a fractional discount");
});

// ── 6. orderKey format validation + legitimate retry ───────────────────────
test("a short or malformed orderKey is rejected", async () => {
  const short = await api("POST", `/public/qr/${created.tokens.key}/orders`, {
    body: {
      items: [{ menuItemId: created.items.available, quantity: 1 }],
      orderKey: "short",
    },
  });
  assert.equal(short.status, 400, "expected 400 for a short orderKey");

  const malformed = await api("POST", `/public/qr/${created.tokens.key}/orders`, {
    body: {
      items: [{ menuItemId: created.items.available, quantity: 1 }],
      orderKey: "bad key with spaces!!!",
    },
  });
  assert.equal(malformed.status, 400, "expected 400 for a malformed orderKey");
});

test("a legitimate retry with the same orderKey returns the same order", async () => {
  const key = "e2e-key-retry-" + Date.now().toString(36);
  const body = {
    items: [{ menuItemId: created.items.available, quantity: 1 }],
    orderKey: key,
  };

  const first = await api("POST", `/public/qr/${created.tokens.idem}/orders`, { body });
  const second = await api("POST", `/public/qr/${created.tokens.idem}/orders`, { body });

  assert.equal(first.status, 201, "first attempt should succeed");
  assert.equal(second.status, 201, "retry should resolve to the existing order");
  assert.equal(
    first.json.data.number,
    second.json.data.number,
    "a retry must return the same order number",
  );
});

// ── 7. Cross-tenant orderKey isolation ─────────────────────────────────────
test("an orderKey from another restaurant cannot retrieve that restaurant's order", async () => {
  const key = "e2e-cross-tenant-" + Date.now().toString(36);

  // Restaurant A (the QR-resolved tenant) creates an order with the key.
  const a = await api("POST", `/public/qr/${created.tokens.valid}/orders`, {
    body: {
      items: [{ menuItemId: created.items.available, quantity: 1 }],
      orderKey: key,
    },
  });
  assert.equal(a.status, 201, "restaurant A should create the order");

  // Restaurant B tries to reuse the same key on its own table. Because the
  // key is globally unique it cannot create a new order, and because the
  // lookup is tenant-scoped it must never return A's order.
  const b = await api("POST", `/public/qr/${created.tokens.foreign}/orders`, {
    body: {
      items: [{ menuItemId: created.items.foreign, quantity: 1 }],
      orderKey: key,
    },
  });
  assert.ok(
    b.status === 409 || b.status === 400,
    "cross-tenant orderKey must not succeed, got " + b.status,
  );
  assert.equal(
    b.json?.data,
    undefined,
    "cross-tenant orderKey must not return another restaurant's order",
  );
});
