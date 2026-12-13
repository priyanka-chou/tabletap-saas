import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 7D — Concurrent order-number uniqueness & pagination cap:
 *   1. Concurrent creation within one restaurant yields unique, contiguous
 *      numbers (per-restaurant advisory lock inside the creation tx).
 *   2. Concurrent creation across two restaurants keeps tenant-local
 *      numbering (each sequence independent).
 *   3. Idempotent retries (sequential + concurrent, owner and public paths)
 *      create no duplicate orders and consume no extra numbers.
 *   4. Sequential creation behavior (numbers, totals) is unchanged.
 *   5. Public QR concurrent placement also yields unique numbers.
 *   6. GET /orders pagination: default pageSize 20, pageSize=1/100 exact,
 *      101 and huge values capped at 100, legacy `limit` capped likewise,
 *      invalid values (0/negative/malformed/fractional) → 400, totals and
 *      page metadata correct.
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101):
 *   node --test test/phase7d-order-numbers.test.mjs
 * Fixtures are synthetic (p7d-prefixed), removed in test.after (scoped).
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const SECRET = process.env.JWT_SECRET;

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
const fixtures = [];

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

function jwtFor(userId, email) {
  return jwt.sign(
    { id: userId, name: "P7D Owner", email, role: "OWNER" },
    SECRET,
    { expiresIn: "10m" },
  );
}

async function seedOwnerRest(key) {
  const userId = `p7duser${key}_${suffix}`;
  const email = `p7d${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now())",
    [userId, `P7D ${key}`, email],
  );
  const restId = `p7drest${key}_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,\'Active\', now())',
    [restId, userId, `P7D ${key} ${suffix}`, `p7d-${key.toLowerCase()}-${suffix}`],
  );
  const fx = { key, userId, email, restId, token: jwtFor(userId, email) };
  fixtures.push(fx);
  return fx;
}

function orderBody(key) {
  return {
    items: [{ name: "P7D Dish", price: 100, quantity: 2 }],
    orderKey: key ?? randomBytes(16).toString("hex"),
  };
}

async function createViaApi(token, key) {
  const res = await api("POST", "/orders", { token, body: orderBody(key) });
  assert.equal(res.status, 201, `create order: ${res.status} ${res.text.slice(0, 200)}`);
  return res.json.data;
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set in .env");
});

test.after(async () => {
  try {
    for (const o of fixtures) {
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [o.restId]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [o.restId]).catch(() => {});
      await client.query("DELETE FROM users WHERE id = $1", [o.userId]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

test("1. concurrent creation in one restaurant produces unique contiguous numbers", async () => {
  const a = await seedOwnerRest("A1");
  const results = await Promise.all(
    Array.from({ length: 10 }, () => createViaApi(a.token)),
  );
  const numbers = results.map((o) => o.number).sort((x, y) => x - y);
  assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], `numbers: ${numbers}`);
  assert.equal(new Set(results.map((o) => o.id)).size, 10, "order ids must be distinct");
  const count = await client.query('SELECT count(*)::int n FROM orders WHERE "restaurantId" = $1', [a.restId]);
  assert.equal(count.rows[0].n, 10);
});

test("2. concurrent creation across two restaurants keeps tenant-local numbering", async () => {
  const a = await seedOwnerRest("A2");
  const b = await seedOwnerRest("B2");
  const jobs = [
    ...Array.from({ length: 5 }, () => createViaApi(a.token).then((o) => ({ t: "A", n: o.number }))),
    ...Array.from({ length: 5 }, () => createViaApi(b.token).then((o) => ({ t: "B", n: o.number }))),
  ];
  const results = await Promise.all(jobs);
  const numsA = results.filter((r) => r.t === "A").map((r) => r.n).sort((x, y) => x - y);
  const numsB = results.filter((r) => r.t === "B").map((r) => r.n).sort((x, y) => x - y);
  assert.deepEqual(numsA, [1, 2, 3, 4, 5], `A numbers: ${numsA}`);
  assert.deepEqual(numsB, [1, 2, 3, 4, 5], `B numbers: ${numsB} (same values allowed across tenants)`);
});

test("3. idempotent retries (sequential and concurrent) create no duplicates and burn no numbers", async () => {
  const a = await seedOwnerRest("A3");
  const key = randomBytes(16).toString("hex");

  const first = await createViaApi(a.token, key);
  const replay = await createViaApi(a.token, key);
  assert.equal(replay.id, first.id, "sequential replay returns the same order");
  assert.equal(replay.number, first.number);

  const key2 = randomBytes(16).toString("hex");
  const [c1, c2] = await Promise.all([createViaApi(a.token, key2), createViaApi(a.token, key2)]);
  assert.equal(c1.id, c2.id, "concurrent replay returns the same order");
  assert.equal(c1.number, c2.number);

  const next = await createViaApi(a.token);
  assert.equal(next.number, first.number + 2, "retries must not consume numbers (orders: #1, #2, next #3)");
  const count = await client.query('SELECT count(*)::int n FROM orders WHERE "restaurantId" = $1', [a.restId]);
  assert.equal(count.rows[0].n, 3, "exactly three orders exist");
});

test("4. sequential creation behavior unchanged (numbers and totals)", async () => {
  const a = await seedOwnerRest("A4");
  for (let i = 1; i <= 3; i++) {
    const o = await createViaApi(a.token);
    assert.equal(o.number, i);
    assert.equal(o.subtotal, 200);
    assert.equal(o.tax, 0);
    assert.equal(o.total, 200);
    assert.equal(o.status, "New");
  }
});

test("5. concurrent public QR placement yields unique numbers; public retry consumes none", async () => {
  const p = await seedOwnerRest("P5");
  const itemId = `p7ditem_${suffix}`;
  await client.query(
    'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,\'P7D Public Dish\',\'Food\',100,true, now())',
    [itemId, p.restId],
  );
  const qrToken = `p7dqr_${suffix}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,7,4,$3,true,\'Available\', now())',
    [`p7dtbl_${suffix}`, p.restId, qrToken],
  );
  const place = (key) => api("POST", `/public/qr/${qrToken}/orders`, {
    body: { items: [{ menuItemId: itemId, quantity: 1 }], orderKey: key },
  });

  // 4 concurrent placements + 1 retry = 5 hits on this token, inside the
  // per-token public-order rate limit (5/min).
  const keys = Array.from({ length: 4 }, () => randomBytes(16).toString("hex"));
  const results = await Promise.all(keys.map(place));
  for (const r of results) assert.equal(r.status, 201, `public place: ${r.status} ${r.text.slice(0, 200)}`);
  const numbers = results.map((r) => r.json.data.number).sort((x, y) => x - y);
  assert.deepEqual(numbers, [1, 2, 3, 4], `public numbers: ${numbers}`);

  const retry = await place(keys[0]);
  assert.equal(retry.status, 201);
  assert.equal(retry.json.data.number, results[0].json.data.number, "public retry replays the same order number");
  const count = await client.query('SELECT count(*)::int n FROM orders WHERE "restaurantId" = $1', [p.restId]);
  assert.equal(count.rows[0].n, 4, "public retry must not create another order");
});

test("6-12. pagination: defaults, exact bounds, caps, invalid values, metadata (105-order restaurant)", async () => {
  const c = await seedOwnerRest("C6");
  // Direct-insert 105 orders (read-path fixture only; placedAt desc == number desc).
  for (let i = 1; i <= 105; i++) {
    await client.query(
      'INSERT INTO orders (id, "restaurantId", number, status, subtotal, tax, discount, total, "orderKey", "placedAt") VALUES ($1,$2,$3,\'New\',100,0,0,100,$4, now() - ($5 || \' minutes\')::interval)',
      [`p7dord${i}_${suffix}`, c.restId, i, `p7dkey${i}_${suffix}`, String(i)],
    );
  }
  const get = (qs) => api("GET", `/orders?${qs}`, { token: c.token });

  // Legacy bare-list shape: no params defaults to the cap (100), limit capped too.
  const legacy = await api("GET", "/orders", { token: c.token });
  assert.equal(legacy.status, 200);
  assert.ok(Array.isArray(legacy.json.data), "legacy shape is a bare array");
  assert.equal(legacy.json.data.length, 100, "omitted limit defaults to the 100 cap");

  const limited = await get("limit=200");
  assert.equal(limited.json.data.length, 100, "limit=200 capped at 100");
  const limited5 = await get("limit=5");
  assert.equal(limited5.json.data.length, 5);

  // Paginated defaults: pageSize omitted -> 20.
  const def = await get("page=1");
  assert.equal(def.status, 200);
  assert.equal(def.json.data.pagination.pageSize, 20, "default pageSize preserved");
  assert.equal(def.json.data.orders.length, 20);
  assert.equal(def.json.data.pagination.total, 105);
  assert.equal(def.json.data.pagination.totalPages, 6);
  assert.equal(def.json.data.pagination.page, 1);

  // pageSize=1 exact.
  const one = await get("page=1&pageSize=1");
  assert.equal(one.json.data.orders.length, 1);
  assert.equal(one.json.data.pagination.pageSize, 1);
  assert.equal(one.json.data.pagination.totalPages, 105);

  // pageSize=100 exact + page 2 remainder, disjoint slices.
  const hundred = await get("page=1&pageSize=100");
  assert.equal(hundred.json.data.orders.length, 100);
  assert.equal(hundred.json.data.pagination.pageSize, 100);
  assert.equal(hundred.json.data.pagination.totalPages, 2);
  const page2 = await get("page=2&pageSize=100");
  assert.equal(page2.json.data.orders.length, 5);
  const ids1 = new Set(hundred.json.data.orders.map((o) => o.id));
  assert.ok(page2.json.data.orders.every((o) => !ids1.has(o.id)), "pages must not overlap");

  // pageSize=101 and huge values capped at effective 100.
  const capped101 = await get("page=1&pageSize=101");
  assert.equal(capped101.json.data.pagination.pageSize, 100, "101 capped to 100");
  assert.equal(capped101.json.data.orders.length, 100);
  const huge = await get("page=1&pageSize=99999");
  assert.equal(huge.json.data.pagination.pageSize, 100, "99999 capped to 100");
  assert.equal(huge.json.data.orders.length, 100);

  // Invalid values -> 400 consistently.
  for (const qs of ["page=0", "page=-1", "pageSize=0", "pageSize=-5", "page=abc", "pageSize=abc", "pageSize=1.5", "limit=0", "limit=-1"]) {
    const r = await get(qs);
    assert.equal(r.status, 400, `${qs}: expected 400, got ${r.status}`);
  }
});
