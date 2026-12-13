import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { io as socketIo } from "socket.io-client";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 5 (customer panel, part B) — order tracking + cancellation + security:
 *   4. Tracking token retrieves only its own order; tampered/foreign tokens
 *      get the generic 404; status changes reflected; DTO leaks nothing.
 *   5. Item cancellation (totals recomputed, last-item → order Cancelled,
 *      table released), whole-order cancellation while New, 409s after the
 *      order advances, cancelled orders immovable, socket + notification.
 *   6. Missing/malformed token fields → generic 404 (never 500/oracle);
 *      owner order API rejects unauthenticated / tracking-token access.
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101):
 *   node --test test/phase5-customer-track-cancel.test.mjs
 *
 * Rate-limit note: /api/public allows 30 req/min per IP and QR order
 * placement 5/min per token. Each placement uses a FRESH table token and
 * this file stays under the per-IP budget. Run alone against a fresh :3101.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";
const SOCKET_HOST = process.env.SOCKET_HOST ?? "http://localhost:3101";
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
const fx = { userA: null, restA: null, items: {}, tables: [] };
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

function jwtFor(userId, email) {
  return jwt.sign(
    { id: userId, name: "P5 Owner", email, role: "OWNER" },
    SECRET,
    { expiresIn: "10m" },
  );
}

async function freshTable() {
  tableSeq += 1;
  const id = `p5ctbl${tableSeq}_${suffix}`;
  const qrToken = `p5cqr${tableSeq}_${suffix}_${randomBytes(4).toString("hex")}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,$3,4,$4,true,\'Available\', now())',
    [id, fx.restA, 60 + tableSeq, qrToken],
  );
  const t = { id, qrToken, number: 60 + tableSeq };
  fx.tables.push(t);
  return t;
}

async function placeOrder(table, items) {
  const orderKey = randomBytes(16).toString("hex");
  const res = await api("POST", `/public/qr/${table.qrToken}/orders`, {
    body: { items, orderKey },
  });
  assert.equal(res.status, 201, `place order: ${res.status} ${res.text.slice(0, 300)}`);
  const row = await client.query('SELECT id, number FROM orders WHERE "orderKey" = $1', [orderKey]);
  assert.equal(row.rows.length, 1);
  return {
    ...res.json.data,
    orderId: row.rows[0].id,
    orderKey,
    table,
  };
}

async function track(token) {
  return api("POST", "/public/orders/track", { body: { token } });
}

async function patchStatus(orderId, status) {
  return api("PATCH", `/orders/${orderId}/status`, {
    token: fx.ownerJwt, body: { status },
  });
}

async function tableStatus(tableId) {
  const r = await client.query("SELECT status FROM tables WHERE id = $1", [tableId]);
  return r.rows[0].status;
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set in .env for owner-token fixtures");

  fx.userA = `p5cuserA_${suffix}`;
  const emailA = `p5c_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P5 CustOwner',$2,'x','OWNER', now())",
    [fx.userA, emailA],
  );
  fx.ownerJwt = jwtFor(fx.userA, emailA);
  fx.restA = `p5crestA_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, settings, "updatedAt") VALUES ($1,$2,$3,$4,$5::jsonb, now())',
    [fx.restA, fx.userA, `P5 Cancel Diner ${suffix}`, `p5-cancel-${suffix}`, JSON.stringify({ taxRate: 0.1, currency: "INR" })],
  );

  const mk = async (key, name, price) => {
    const id = `p5citem_${key}_${suffix}`;
    await client.query(
      'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,$3,\'Food\',$4,true, now())',
      [id, fx.restA, name, price],
    );
    fx.items[key] = id;
  };
  await mk("burger", "P5C Burger", 100);
  await mk("fries", "P5C Fries", 50);

  fx.t1 = await freshTable();
  fx.o1 = await placeOrder(fx.t1, [
    { menuItemId: fx.items.burger, quantity: 2 },
    { menuItemId: fx.items.fries, quantity: 1 },
  ]);
  fx.burgerLine = fx.o1.items.find((i) => i.name === "P5C Burger");
  fx.friesLine = fx.o1.items.find((i) => i.name === "P5C Fries");
});

test.after(async () => {
  try {
    if (fx.restA) {
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [fx.restA]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [fx.restA]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [fx.restA]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [fx.restA]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [fx.restA]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [fx.restA]).catch(() => {});
    }
    if (fx.userA) await client.query("DELETE FROM users WHERE id = $1", [fx.userA]).catch(() => {});
  } finally {
    await client.end();
  }
});

// ───────────────────────── 4. Order tracking ─────────────────────────

test("4a. valid tracking token returns the order with correct totals and no internal fields", async () => {
  const res = await track(fx.o1.trackingToken);
  assert.equal(res.status, 200, `track: ${res.status} ${res.text.slice(0, 200)}`);
  assert.equal(res.json.data.number, fx.o1.number);
  assert.equal(res.json.data.status, "New");
  assert.equal(res.json.data.tableNumber, fx.t1.number);
  // 2×100 + 1×50 = 250; tax 10% = 25; total 275.
  assert.equal(res.json.data.subtotal, 250);
  assert.equal(res.json.data.tax, 25);
  assert.equal(res.json.data.total, 275);
  for (const forbidden of ["id", "tableId", "restaurantId", "orderKey", "trackingTokenHash", "ownerId"]) {
    assert.ok(!(forbidden in res.json.data), `tracking DTO must not expose ${forbidden}`);
  }
});

test("4b. tampered and unknown well-formed tokens get the generic 404 (no oracle)", async () => {
  const tok = fx.o1.trackingToken;
  const flipped = tok.slice(0, -1) + (tok.endsWith("A") ? "B" : "A");
  const tampered = await track(flipped);
  assert.equal(tampered.status, 404, `tampered token: expected 404, got ${tampered.status}`);

  const unknown = await track(randomBytes(32).toString("base64url"));
  assert.equal(unknown.status, 404, `unknown token: expected 404, got ${unknown.status}`);
  assert.equal(tampered.json.message, unknown.json.message, "messages must be identical");
});

test("4c. each tracking token returns only its own order", async () => {
  fx.t2 = await freshTable();
  fx.o2 = await placeOrder(fx.t2, [{ menuItemId: fx.items.burger, quantity: 1 }]);
  assert.notEqual(fx.o2.number, fx.o1.number);

  const mine = await track(fx.o1.trackingToken);
  assert.equal(mine.status, 200);
  assert.equal(mine.json.data.number, fx.o1.number, "token1 must return order1 only");

  const other = await track(fx.o2.trackingToken);
  assert.equal(other.status, 200);
  assert.equal(other.json.data.number, fx.o2.number, "token2 must return order2 only");
});

// ───────────────────────── 5. Cancellation ─────────────────────────

test("5a. cancelling one item while New recomputes totals (incl. tax), keeps order + table", async () => {
  const res = await api("POST", "/public/orders/cancel-item", {
    body: { token: fx.o1.trackingToken, itemId: fx.friesLine.id },
  });
  assert.equal(res.status, 200, `cancel-item: ${res.status} ${res.text.slice(0, 300)}`);
  assert.equal(res.json.data.status, "New");
  // Remaining: 2×100 = 200; tax 10% = 20; total 220.
  assert.equal(res.json.data.subtotal, 200);
  assert.equal(res.json.data.tax, 20);
  assert.equal(res.json.data.total, 220);
  const fries = res.json.data.items.find((i) => i.id === fx.friesLine.id);
  assert.equal(fries.status, "Cancelled");
  const burger = res.json.data.items.find((i) => i.id === fx.burgerLine.id);
  assert.equal(burger.status, "Active");
  assert.equal(await tableStatus(fx.t1.id), "Occupied", "partial cancel must not release the table");

  const notif = await client.query(
    'SELECT count(*)::int n FROM notifications WHERE "restaurantId" = $1 AND "orderId" = $2 AND type = \'ORDER_STATUS\'',
    [fx.restA, fx.o1.orderId],
  );
  assert.ok(notif.rows[0].n >= 1, "item cancellation must notify the restaurant");
});

test("5b. re-cancelling the same item -> 409; another order's itemId under this token -> 404", async () => {
  const again = await api("POST", "/public/orders/cancel-item", {
    body: { token: fx.o1.trackingToken, itemId: fx.friesLine.id },
  });
  assert.equal(again.status, 409, `re-cancel item: expected 409, got ${again.status}`);

  const foreignLine = fx.o2.items[0];
  const foreign = await api("POST", "/public/orders/cancel-item", {
    body: { token: fx.o1.trackingToken, itemId: foreignLine.id },
  });
  assert.equal(foreign.status, 404, `foreign item under token1: expected 404, got ${foreign.status}`);
});

test("5c. cancelling the last active item cancels the whole order and releases the table", async () => {
  const res = await api("POST", "/public/orders/cancel-item", {
    body: { token: fx.o1.trackingToken, itemId: fx.burgerLine.id },
  });
  assert.equal(res.status, 200, `cancel last item: ${res.status} ${res.text.slice(0, 300)}`);
  assert.equal(res.json.data.status, "Cancelled");
  assert.equal(res.json.data.subtotal, 0);
  assert.equal(res.json.data.tax, 0);
  assert.equal(res.json.data.total, 0);
  assert.equal(await tableStatus(fx.t1.id), "Available", "full cancellation releases the table");
});

test("5d. a cancelled order cannot be manipulated (customer 409s, owner reopen 400)", async () => {
  const whole = await api("POST", "/public/orders/cancel", { body: { token: fx.o1.trackingToken } });
  assert.equal(whole.status, 409, `cancel cancelled order: expected 409, got ${whole.status}`);

  const item = await api("POST", "/public/orders/cancel-item", {
    body: { token: fx.o1.trackingToken, itemId: fx.burgerLine.id },
  });
  assert.equal(item.status, 409, `item-cancel on cancelled order: expected 409, got ${item.status}`);

  const reopen = await patchStatus(fx.o1.orderId, "Preparing");
  assert.equal(reopen.status, 400, `owner reopen of cancelled order: expected 400, got ${reopen.status}`);
});

test("5e. once Preparing, customer whole-order and item cancellation are refused (409); tracking reflects it", async () => {
  fx.t3 = await freshTable();
  fx.o3 = await placeOrder(fx.t3, [
    { menuItemId: fx.items.burger, quantity: 1 },
    { menuItemId: fx.items.fries, quantity: 1 },
  ]);
  const adv = await patchStatus(fx.o3.orderId, "Preparing");
  assert.equal(adv.status, 200, `owner advance: ${adv.status} ${adv.text.slice(0, 200)}`);

  const tracked = await track(fx.o3.trackingToken);
  assert.equal(tracked.status, 200);
  assert.equal(tracked.json.data.status, "Preparing");

  const whole = await api("POST", "/public/orders/cancel", { body: { token: fx.o3.trackingToken } });
  assert.equal(whole.status, 409, `cancel Preparing order: expected 409, got ${whole.status}`);

  const itemLine = fx.o3.items[0];
  const item = await api("POST", "/public/orders/cancel-item", {
    body: { token: fx.o3.trackingToken, itemId: itemLine.id },
  });
  assert.equal(item.status, 409, `cancel-item on Preparing order: expected 409, got ${item.status}`);
});

test("5f. a Completed order refuses customer cancellation (409) and tracks as Completed", async () => {
  for (const status of ["Ready", "Served", "Completed"]) {
    const r = await patchStatus(fx.o3.orderId, status);
    assert.equal(r.status, 200, `advance to ${status}: ${r.status}`);
  }
  const tracked = await track(fx.o3.trackingToken);
  assert.equal(tracked.json.data.status, "Completed");

  const whole = await api("POST", "/public/orders/cancel", { body: { token: fx.o3.trackingToken } });
  assert.equal(whole.status, 409, `cancel Completed order: expected 409, got ${whole.status}`);
});

test("5g. whole-order cancel while New: 200 Cancelled, table freed, owner socket + notification", async () => {
  fx.t4 = await freshTable();
  fx.o4 = await placeOrder(fx.t4, [{ menuItemId: fx.items.fries, quantity: 3 }]);

  const socket = socketIo(SOCKET_HOST, {
    transports: ["websocket"],
    extraHeaders: { Authorization: `Bearer ${fx.ownerJwt}` },
    reconnection: false,
  });
  const gotStatus = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 6000);
    socket.once("order:status", (payload) => { clearTimeout(timer); resolve(payload); });
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket connect timeout")), 8000);
    socket.on("connect", () => { clearTimeout(timer); resolve(); });
    socket.on("connect_error", (e) => { clearTimeout(timer); reject(e); });
  });

  try {
    const res = await api("POST", "/public/orders/cancel", { body: { token: fx.o4.trackingToken } });
    assert.equal(res.status, 200, `whole cancel: ${res.status} ${res.text.slice(0, 300)}`);
    assert.equal(res.json.data.status, "Cancelled");
    assert.equal(await tableStatus(fx.t4.id), "Available");

    const payload = await gotStatus;
    assert.ok(payload, "owner room must receive order:status for the customer cancellation");
    assert.equal(payload.orderId, fx.o4.orderId);
    assert.equal(payload.status, "Cancelled");
  } finally {
    socket.close();
  }

  const notif = await client.query(
    'SELECT count(*)::int n FROM notifications WHERE "restaurantId" = $1 AND "orderId" = $2 AND title = \'Order cancelled by customer\'',
    [fx.restA, fx.o4.orderId],
  );
  assert.ok(notif.rows[0].n >= 1, "whole-order cancellation must create a notification");
});

// ───────────────────────── 6. Customer security ─────────────────────────

test("6a. missing/malformed token fields -> generic 404 / explicit 400, never 500", async () => {
  const noToken = await api("POST", "/public/orders/track", { body: {} });
  assert.equal(noToken.status, 404, `track without token: expected 404, got ${noToken.status}`);

  const short = await api("POST", "/public/orders/track", { body: { token: "short" } });
  assert.equal(short.status, 404, `track short token: expected 404, got ${short.status}`);

  const cancelNone = await api("POST", "/public/orders/cancel", { body: {} });
  assert.equal(cancelNone.status, 404, `cancel without token: expected 404, got ${cancelNone.status}`);

  const noItem = await api("POST", "/public/orders/cancel-item", {
    body: { token: fx.o2.trackingToken, itemId: "" },
  });
  assert.equal(noItem.status, 400, `cancel-item without itemId: expected 400, got ${noItem.status}`);
});

test("6b. owner order API rejects unauthenticated and tracking-token access (401)", async () => {
  const anon = await api("GET", `/orders/${fx.o1.orderId}`);
  assert.equal(anon.status, 401, `anonymous order read: expected 401, got ${anon.status}`);

  const withTracking = await api("GET", `/orders/${fx.o1.orderId}`, { token: fx.o1.trackingToken });
  assert.equal(withTracking.status, 401, `tracking-token order read: expected 401, got ${withTracking.status}`);
});
