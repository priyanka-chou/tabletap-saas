import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 5 (customer panel, part A) — QR/public menu + checkout/order placement:
 *   1. Valid QR loads correct restaurant/table; unavailable items hidden;
 *      invalid/unknown/malformed tokens rejected; no private fields exposed.
 *   3. Order placement: DB-authoritative prices & settings tax, tamper
 *      resistance (price/restaurantId/tableId/discount), validation,
 *      idempotency, disabled-table rejection, occupied-table behavior.
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101):
 *   node --test test/phase5-customer-menu-order.test.mjs
 *
 * Rate-limit note: /api/public allows 30 req/min per IP and QR order
 * placement 5/min per token. Each placement test uses a FRESH table token;
 * this file keeps total public calls well under the per-IP budget. Run it
 * alone against a freshly started :3101 backend (see part B for the rest).
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";

/* Safety guard (same pattern as the other backend suites). */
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

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const fx = { userA: null, restA: null, restB: null, userB: null, tokenA: null, tables: [], items: {} };
let tableSeq = 0;

async function api(method, path, { body, token } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

async function freshTable({ enabled = true } = {}) {
  tableSeq += 1;
  const id = `p5tbl${tableSeq}_${suffix}`;
  const qrToken = `p5qr${tableSeq}_${suffix}_${randomBytes(4).toString("hex")}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,$3,4,$4,$5,\'Available\', now())',
    [id, fx.restA, 40 + tableSeq, qrToken, enabled],
  );
  const t = { id, qrToken, number: 40 + tableSeq };
  fx.tables.push(t);
  return t;
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");

  fx.userA = `p5userA_${suffix}`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P5 Cust A',$2,'x','OWNER', now())",
    [fx.userA, `p5a_${suffix}@test.local`],
  );
  fx.restA = `p5restA_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, settings, "updatedAt") VALUES ($1,$2,$3,$4,$5::jsonb, now())',
    [fx.restA, fx.userA, `P5 Diner ${suffix}`, `p5-diner-${suffix}`, JSON.stringify({ taxRate: 0.1, currency: "INR" })],
  );
  fx.userB = `p5userB_${suffix}`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P5 Cust B',$2,'x','OWNER', now())",
    [fx.userB, `p5b_${suffix}@test.local`],
  );
  fx.restB = `p5restB_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, "updatedAt") VALUES ($1,$2,$3,$4, now())',
    [fx.restB, fx.userB, `P5 Other ${suffix}`, `p5-other-${suffix}`],
  );

  const mk = async (key, rest, name, price, available) => {
    const id = `p5item_${key}_${suffix}`;
    await client.query(
      'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,$3,\'Food\',$4,$5, now())',
      [id, rest, name, price, available],
    );
    fx.items[key] = id;
  };
  await mk("burger", fx.restA, "P5 Burger", 100, true);
  await mk("fries", fx.restA, "P5 Fries", 50, true);
  await mk("secret", fx.restA, "P5 SecretDish", 999, false);
  await mk("foreign", fx.restB, "P5 ForeignDish", 70, true);

  fx.mainTable = await freshTable();
});

test.after(async () => {
  try {
    for (const rest of [fx.restA, fx.restB]) {
      if (!rest) continue;
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [rest]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [rest]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [rest]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [rest]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [rest]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [rest]).catch(() => {});
    }
    for (const u of [fx.userA, fx.userB]) {
      if (u) await client.query("DELETE FROM users WHERE id = $1", [u]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

// ───────────────────────── 1. QR and public menu ─────────────────────────

test("1a. valid QR token loads correct restaurant + table; unavailable items hidden; no private fields", async () => {
  const res = await api("GET", `/public/qr/${fx.mainTable.qrToken}/menu`);
  assert.equal(res.status, 200, `qr menu: ${res.status} ${res.text.slice(0, 200)}`);
  assert.equal(res.json.data.restaurant.name, `P5 Diner ${suffix}`);
  assert.equal(res.json.data.restaurant.slug, `p5-diner-${suffix}`);
  assert.equal(res.json.data.tableNumber, fx.mainTable.number);

  const names = res.json.data.items.map((i) => i.name);
  assert.ok(names.includes("P5 Burger") && names.includes("P5 Fries"), `items: ${names}`);
  assert.ok(!names.includes("P5 SecretDish"), "unavailable item must not appear on the public menu");

  for (const item of res.json.data.items) {
    assert.deepEqual(
      Object.keys(item).sort(),
      ["category", "categoryId", "description", "id", "imageUrl", "name", "price"],
      `public item keys must be the whitelist only: ${Object.keys(item)}`,
    );
  }
  const restKeys = Object.keys(res.json.data.restaurant);
  for (const forbidden of ["ownerId", "email", "password", "qrToken"]) {
    assert.ok(!restKeys.includes(forbidden), `restaurant payload must not expose ${forbidden}`);
  }
});

test("1b. unknown and malformed QR tokens are rejected with 400", async () => {
  const unknown = await api("GET", "/public/qr/definitely-unknown-token-123/menu");
  assert.equal(unknown.status, 400, `unknown token: expected 400, got ${unknown.status}`);
  assert.equal(unknown.json.message, "Invalid table QR code");

  const malformed = await api("GET", `/public/qr/${encodeURIComponent("!!!@@@###")}/menu`);
  assert.equal(malformed.status, 400, `malformed token: expected 400, got ${malformed.status}`);
  assert.equal(malformed.json.message, "Invalid table QR code");
});

test("1c. slug menu endpoint resolves the restaurant; unknown slug 404s", async () => {
  const ok = await api("GET", `/public/menu/p5-diner-${suffix}`);
  assert.equal(ok.status, 200, `slug menu: ${ok.status}`);
  assert.equal(ok.json.data.restaurant.name, `P5 Diner ${suffix}`);

  const missing = await api("GET", "/public/menu/no-such-slug-xyz");
  assert.equal(missing.status, 404, `unknown slug: expected 404, got ${missing.status}`);
});

// ───────────────────────── 3. Checkout / order placement ─────────────────────────

test("3a. placement uses DB prices + settings tax; tampered price/restaurantId/tableId/taxRate ignored", async () => {
  const t = await freshTable();
  const key = randomBytes(16).toString("hex");
  const res = await api("POST", `/public/qr/${t.qrToken}/orders`, {
    body: {
      items: [{ menuItemId: fx.items.burger, quantity: 2, price: 1 }],
      restaurantId: fx.restB,
      tableId: "tampered-table-id",
      taxRate: 0,
      orderKey: key,
    },
  });
  assert.equal(res.status, 201, `tampered order: ${res.status} ${res.text.slice(0, 300)}`);
  // DB-authoritative: 2 × ₹100 = 200 (client price 1 ignored), tax 10% = 20 (client taxRate 0 ignored).
  assert.equal(res.json.data.subtotal, 200);
  assert.equal(res.json.data.tax, 20);
  assert.equal(res.json.data.discount, 0);
  assert.equal(res.json.data.total, 220);
  assert.equal(res.json.data.tableNumber, t.number);
  assert.match(res.json.data.trackingToken, /^[A-Za-z0-9_-]{43}$/);
  fx.orderKeyA = key;
  fx.tableA = t;

  // Response whitelist: no internal ids / idempotency key / token hash.
  for (const forbidden of ["id", "tableId", "restaurantId", "orderKey", "trackingTokenHash"]) {
    assert.ok(!(forbidden in res.json.data), `order response must not expose ${forbidden}`);
  }

  // Persistence: order stored under the token's restaurant/table, table Occupied.
  const row = await client.query(
    'SELECT "restaurantId", "tableId", status, subtotal, tax, total FROM orders WHERE "orderKey" = $1',
    [key],
  );
  assert.equal(row.rows.length, 1);
  assert.equal(row.rows[0].restaurantId, fx.restA);
  assert.equal(row.rows[0].tableId, t.id);
  assert.equal(row.rows[0].status, "New");
  const tbl = await client.query('SELECT status FROM tables WHERE id = $1', [t.id]);
  assert.equal(tbl.rows[0].status, "Occupied", "placing an order marks the table Occupied");
});

test("3b. invalid quantities and missing fields are rejected with 400 (fresh table per case)", async () => {
  const cases = [
    [{ items: [{ menuItemId: fx.items.burger, quantity: 0 }] }, /quantity/],
    [{ items: [{ menuItemId: fx.items.burger, quantity: -1 }] }, /quantity/],
    [{ items: [{ menuItemId: fx.items.burger, quantity: 1.5 }] }, /quantity/],
    [{ items: [{ menuItemId: fx.items.burger, quantity: 21 }] }, /quantity/],
    [{}, /items/],
    [{ items: [] }, /items/],
    [{ items: [{ quantity: 1 }] }, /menuItemId/],
  ];
  for (const [body, pattern] of cases) {
    const t = await freshTable();
    const res = await api("POST", `/public/qr/${t.qrToken}/orders`, { body });
    assert.equal(res.status, 400, `${JSON.stringify(body)}: expected 400, got ${res.status}: ${res.text.slice(0, 200)}`);
    assert.match(res.json.message, pattern);
  }
});

test("3c. unavailable item rejected (400); another restaurant's item rejected (404)", async () => {
  const t1 = await freshTable();
  const unavail = await api("POST", `/public/qr/${t1.qrToken}/orders`, {
    body: { items: [{ menuItemId: fx.items.secret, quantity: 1 }] },
  });
  assert.equal(unavail.status, 400, `unavailable: expected 400, got ${unavail.status}`);

  const t2 = await freshTable();
  const foreign = await api("POST", `/public/qr/${t2.qrToken}/orders`, {
    body: { items: [{ menuItemId: fx.items.foreign, quantity: 1 }] },
  });
  assert.equal(foreign.status, 404, `cross-restaurant item: expected 404, got ${foreign.status}`);
});

test("3d. disabled table rejects new orders with 400", async () => {
  const t = await freshTable({ enabled: false });
  const res = await api("POST", `/public/qr/${t.qrToken}/orders`, {
    body: { items: [{ menuItemId: fx.items.burger, quantity: 1 }] },
  });
  assert.equal(res.status, 400, `disabled table: expected 400, got ${res.status}: ${res.text.slice(0, 200)}`);
  assert.match(res.json.message, /not accepting new orders/);
});

test("3e. duplicate orderKey replays the same order (one DB row); malformed orderKey 400", async () => {
  const again = await api("POST", `/public/qr/${fx.tableA.qrToken}/orders`, {
    body: { items: [{ menuItemId: fx.items.burger, quantity: 2 }], orderKey: fx.orderKeyA },
  });
  assert.equal(again.status, 201, `idempotent replay: ${again.status} ${again.text.slice(0, 200)}`);
  const rows = await client.query('SELECT count(*)::int n FROM orders WHERE "orderKey" = $1', [fx.orderKeyA]);
  assert.equal(rows.rows[0].n, 1, "replay must not create a second order row");

  const t = await freshTable();
  const bad = await api("POST", `/public/qr/${t.qrToken}/orders`, {
    body: { items: [{ menuItemId: fx.items.burger, quantity: 1 }], orderKey: "short" },
  });
  assert.equal(bad.status, 400, `short orderKey: expected 400, got ${bad.status}`);
});

test("3f. an Occupied table still accepts a further order from the same QR", async () => {
  const res = await api("POST", `/public/qr/${fx.tableA.qrToken}/orders`, {
    body: { items: [{ menuItemId: fx.items.fries, quantity: 1 }] },
  });
  assert.equal(res.status, 201, `second order on occupied table: ${res.status} ${res.text.slice(0, 200)}`);
  const tbl = await client.query('SELECT status FROM tables WHERE id = $1', [fx.tableA.id]);
  assert.equal(tbl.rows[0].status, "Occupied");
});

test("3g. malformed JSON body is rejected with 400 (never 500)", async () => {
  const t = await freshTable();
  const res = await fetch(`${API}/public/qr/${t.qrToken}/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not valid json",
  });
  assert.equal(res.status, 400, `malformed JSON: expected 400, got ${res.status}`);
});
