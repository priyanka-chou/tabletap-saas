import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * TAX end-to-end (isolated stack :3101 + tabletap_test_audit):
 *   - 5% / 18% / 0% restaurant settings applied to public QR orders.
 *   - client-supplied taxRate/tax/total are ignored (tamper resistance).
 *   - two restaurants use their own tax settings (tenant isolation).
 *   - order detail, tracking DTO, receipts source and reports agree with
 *     the backend-calculated stored amounts.
 *   - changing settings never retroactively changes an existing order,
 *     including the line-item cancellation recalculation.
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101).
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";

{
  const __db = (() => {
    try { return new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ""); }
    catch { return ""; }
  })();
  if (__db !== "tabletap_test_audit" || !API.includes(":3101")) {
    throw new Error(
      `Refusing unsafe test target: DATABASE_URL db="${__db}" (want tabletap_test_audit), API="${API}" (want port 3101). Aborting before any DB mutation.`,
    );
  }
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const fx = { users: [], rests: [], tables: [], items: {} };
const ownerPassword = "ownerpass123";

async function api(method, path, { body, token } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

async function seedTenant(key, taxRate) {
  const userId = `taxtuser${key}_${suffix}`;
  const email = `taxt${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    'INSERT INTO users (id, name, email, password, role, "updatedAt") VALUES ($1,$2,$3,$4,\'OWNER\', now())',
    [userId, `Tax Owner ${key}`, email, await bcrypt.hash(ownerPassword, 10)],
  );
  fx.users.push(userId);
  const restId = `taxtrest${key}_${suffix}`;
  const slug = `taxt-${key.toLowerCase()}-${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, settings, "updatedAt") VALUES ($1,$2,$3,$4,$5::jsonb, now())',
    [restId, userId, `Tax Diner ${key}`, slug, JSON.stringify({ taxRate, currency: "INR" })],
  );
  fx.rests.push(restId);

  let tableSeq = 0;
  const table = async () => {
    tableSeq += 1;
    const id = `taxttbl${key}${tableSeq}_${suffix}`;
    const qrToken = `taxtqr${key}${tableSeq}_${suffix}_${randomBytes(4).toString("hex")}`;
    await client.query(
      'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,$3,4,$4,true,\'Available\', now())',
      [id, restId, 80 + tableSeq, qrToken],
    );
    fx.tables.push(id);
    return { id, qrToken, number: 80 + tableSeq };
  };

  const item = async (label, price) => {
    const id = `taxtitem${key}${label.replace(/\W/g, "")}_${suffix}`;
    await client.query(
      'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,$3,\'Food\',$4,true, now())',
      [id, restId, `TAX ${key} ${label}`, price],
    );
    fx.items[`${key}_${label}`] = id;
    return id;
  };

  const login = await api("POST", "/auth/login", {
    body: { email, password: ownerPassword },
  });
  assert.equal(login.status, 200, login.text.slice(0, 200));

  return { userId, email, restId, slug, ownerToken: login.json.data.token, table, item };
}

async function place(table, items, extra = {}) {
  const orderKey = randomBytes(16).toString("hex");
  const res = await api("POST", `/public/qr/${table.qrToken}/orders`, {
    body: { items, orderKey, ...extra },
  });
  assert.equal(res.status, 201, res.text.slice(0, 300));
  return {
    order: res.json.data,
    trackingToken: res.json.data.trackingToken,
    orderKey,
  };
}

async function track(token) {
  const res = await api("POST", "/public/orders/track", { body: { token } });
  assert.equal(res.status, 200, res.text.slice(0, 200));
  return res.json.data;
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit");

  fx.a = await seedTenant("A", 0.05);
  fx.b = await seedTenant("B", 0.18);
  fx.aTable = await fx.a.table();
  fx.bTable = await fx.b.table();
  fx.aItem1 = await fx.a.item("One", 500);
  fx.aItem2 = await fx.a.item("Two", 300);
  fx.bItem = await fx.b.item("One", 1000);
});

test.after(async () => {
  try {
    for (const rest of fx.rests) {
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [rest]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [rest]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [rest]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [rest]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [rest]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [rest]).catch(() => {});
    }
    for (const u of fx.users) await client.query("DELETE FROM users WHERE id = $1", [u]).catch(() => {});
  } finally {
    await client.end();
  }
});

test("5% tax applies from settings; client taxRate/tax/total are ignored", async () => {
  const { order, trackingToken, orderKey } = await place(fx.aTable, [
    { menuItemId: fx.aItem1, quantity: 2, price: 1 },
  ], { taxRate: 0, tax: 999, total: 1 });

  assert.equal(order.subtotal, 1000);
  assert.equal(order.tax, 50, "5% of 1000");
  assert.equal(order.total, 1050);

  const tracked = await track(trackingToken);
  assert.equal(tracked.tax, 50);
  assert.equal(tracked.total, 1050);

  const row = await client.query(
    'SELECT subtotal, tax, discount, total FROM orders WHERE "orderKey" = $1',
    [orderKey],
  );
  assert.deepEqual(row.rows[0], { subtotal: 1000, tax: 50, discount: 0, total: 1050 });
  fx.order5 = { order, trackingToken, orderKey };
});

test("18% tax applies for the second restaurant (per-tenant settings)", async () => {
  const { order, trackingToken } = await place(fx.bTable, [
    { menuItemId: fx.bItem, quantity: 1 },
  ]);
  assert.equal(order.subtotal, 1000);
  assert.equal(order.tax, 180, "18% of 1000");
  assert.equal(order.total, 1180);
  assert.equal((await track(trackingToken)).tax, 180);
});

test("0% tax via Settings API shows zero; 18% via Settings API applies to new orders", async () => {
  let saved = await api("PUT", "/restaurants/me/settings", {
    token: fx.a.ownerToken,
    body: { settings: { taxRate: 0, currency: "INR" } },
  });
  assert.equal(saved.status, 200, saved.text.slice(0, 300));
  assert.equal(saved.json.data.settings.taxRate, 0);

  let placed = await place(fx.aTable, [{ menuItemId: fx.aItem1, quantity: 1 }]);
  assert.equal(placed.order.subtotal, 500);
  assert.equal(placed.order.tax, 0);
  assert.equal(placed.order.total, 500);

  saved = await api("PUT", "/restaurants/me/settings", {
    token: fx.a.ownerToken,
    body: { settings: { taxRate: 0.18, currency: "INR" } },
  });
  assert.equal(saved.status, 200, saved.text.slice(0, 300));
  assert.equal(saved.json.data.settings.taxRate, 0.18);

  placed = await place(fx.aTable, [{ menuItemId: fx.aItem1, quantity: 1 }]);
  assert.equal(placed.order.tax, 90, "18% of 500");
  assert.equal(placed.order.total, 590);
});

test("changing tax settings never retroactively changes an existing order, including item cancellation", async () => {
  // Back to 5%, create an order with two lines (subtotal 800, tax 40).
  let saved = await api("PUT", "/restaurants/me/settings", {
    token: fx.a.ownerToken,
    body: { settings: { taxRate: 0.05, currency: "INR" } },
  });
  assert.equal(saved.status, 200);

  const { order, trackingToken } = await place(fx.aTable, [
    { menuItemId: fx.aItem1, quantity: 1 },
    { menuItemId: fx.aItem2, quantity: 1 },
  ]);
  assert.equal(order.subtotal, 800);
  assert.equal(order.tax, 40);
  assert.equal(order.total, 840);

  // Owner raises tax to 18%.
  saved = await api("PUT", "/restaurants/me/settings", {
    token: fx.a.ownerToken,
    body: { settings: { taxRate: 0.18, currency: "INR" } },
  });
  assert.equal(saved.status, 200);

  // Cancel the 300 line: remaining 500 must still use the order's 5% rate.
  const item2 = order.items.find((i) => i.price === 300);
  assert.ok(item2, "second line present");
  const cancelled = await api("POST", "/public/orders/cancel-item", {
    body: { token: trackingToken, itemId: item2.id },
  });
  assert.equal(cancelled.status, 200, cancelled.text.slice(0, 300));
  assert.equal(cancelled.json.data.subtotal, 500);
  assert.equal(cancelled.json.data.tax, 25, "original 5% rate, not the current 18%");
  assert.equal(cancelled.json.data.total, 525);

  // The earlier 5% order also keeps its original amounts.
  assert.equal((await track(fx.order5.trackingToken)).tax, 50);
});

test("order detail, receipt data and reports agree with stored backend totals", async () => {
  // Use the real order id from the database (public DTO intentionally hides it).
  const row = await client.query('SELECT id FROM orders WHERE "orderKey" = $1', [fx.order5.orderKey]);
  const orderId = row.rows[0].id;
  const detail = await api("GET", `/orders/${orderId}`, { token: fx.a.ownerToken });
  assert.equal(detail.status, 200, detail.text.slice(0, 200));
  assert.equal(detail.json.data.subtotal, 1000);
  assert.equal(detail.json.data.tax, 50);
  assert.equal(detail.json.data.total, 1050);

  // Receipt component renders the stored order figures.
  const fs = await import("node:fs");
  const receipt = fs.readFileSync(
    "../frontend/src/components/Restaurant/OrderReceipt.tsx",
    "utf8",
  );
  assert.match(receipt, /order\.tax/, "receipt shows the stored tax");
  assert.match(receipt, /order\.total/, "receipt shows the stored total");

  const reports = await api("GET", "/reports?range=Today", { token: fx.a.ownerToken });
  assert.equal(reports.status, 200, reports.text.slice(0, 300));
  const dbSum = await client.query(
    'SELECT COALESCE(sum(total),0)::int s FROM orders WHERE "restaurantId" = $1 AND status <> \'Cancelled\' AND "placedAt" >= date_trunc(\'day\', now())',
    [fx.a.restId],
  );
  assert.equal(reports.json.data.summary.revenue, dbSum.rows[0].s);
});
