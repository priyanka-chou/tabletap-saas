import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { io as socketIo } from "socket.io-client";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 7A — Order status atomicity & idempotency (live API + PostgreSQL):
 *   1. Normal New → Preparing → Ready → Served → Completed workflow.
 *   2. Same-status PATCH produces no duplicate notification/event.
 *   3. Same-status Completed does not change completedAt (or payment).
 *   4. Invalid transition does not mutate the order or the table.
 *   5. Failed order update does not release the table.
 *   6. Completed/Cancelled terminal states release the table atomically
 *      with the status update.
 *   7. Two concurrent advances cannot create duplicate side effects.
 *   8. Cross-restaurant access remains isolated (404, no mutation).
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101):
 *   node --test test/phase7a-order-status.test.mjs
 *
 * Fixtures are synthetic (p7a-prefixed) and removed in test.after with
 * scoped deletes only.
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
const fx = {};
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
    { id: userId, name: "P7A Owner", email, role: "OWNER" },
    SECRET,
    { expiresIn: "10m" },
  );
}

async function freshTable(restId) {
  tableSeq += 1;
  const id = `p7atbl${tableSeq}_${suffix}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,$3,4,$4,true,\'Available\', now())',
    [id, restId, 70 + tableSeq, `p7aqrtok${tableSeq}_${suffix}`],
  );
  return { id, number: 70 + tableSeq };
}

async function createOrder(rest, table) {
  const res = await api("POST", "/orders", {
    token: rest.token,
    body: {
      tableId: table.id,
      items: [{ name: "P7A Dish", price: 100, quantity: 2 }],
      orderKey: randomBytes(16).toString("hex"),
    },
  });
  assert.equal(res.status, 201, `create order: ${res.status} ${res.text.slice(0, 300)}`);
  assert.equal(res.json.data.status, "New");
  return res.json.data;
}

function patchStatus(token, orderId, status, extra) {
  return api("PATCH", `/orders/${orderId}/status`, { token, body: { status, ...(extra || {}) } });
}

async function dbOrder(orderId) {
  const r = await client.query(
    'SELECT status, "completedAt", "paymentMethod", "paymentStatus" FROM orders WHERE id = $1',
    [orderId],
  );
  return r.rows[0];
}

async function tableStatus(tableId) {
  const r = await client.query("SELECT status FROM tables WHERE id = $1", [tableId]);
  return r.rows[0].status;
}

async function notifCount(orderId) {
  const r = await client.query(
    'SELECT count(*)::int n FROM notifications WHERE "orderId" = $1 AND type = \'ORDER_STATUS\'',
    [orderId],
  );
  return r.rows[0].n;
}

async function connectOwnerSocket(token) {
  const socket = socketIo(SOCKET_HOST, {
    transports: ["websocket"],
    extraHeaders: { Authorization: `Bearer ${token}` },
    reconnection: false,
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket connect timeout")), 8000);
    socket.on("connect", () => { clearTimeout(timer); resolve(); });
    socket.on("connect_error", (e) => { clearTimeout(timer); reject(e); });
  });
  return socket;
}

/** Collect order:status payloads for `orderId` for `ms`, then close. */
function collectStatus(socket, orderId, ms) {
  const seen = [];
  const handler = (p) => { if (p.orderId === orderId) seen.push(p.status); };
  socket.on("order:status", handler);
  return new Promise((resolve) => {
    setTimeout(() => { socket.off("order:status", handler); resolve(seen); }, ms);
  });
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set in .env");

  const seed = async (key) => {
    const userId = `p7auser${key}_${suffix}`;
    const email = `p7a${key.toLowerCase()}_${suffix}@test.local`;
    await client.query(
      "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now())",
      [userId, `P7A ${key}`, email],
    );
    const restId = `p7arest${key}_${suffix}`;
    await client.query(
      'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,\'Active\', now())',
      [restId, userId, `P7A ${key} ${suffix}`, `p7a-${key.toLowerCase()}-${suffix}`],
    );
    return { userId, email, restId, token: jwtFor(userId, email) };
  };
  fx.A = await seed("A");
  fx.B = await seed("B");
});

test.after(async () => {
  try {
    for (const o of [fx.A, fx.B]) {
      if (!o?.restId) continue;
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [o.restId]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [o.restId]).catch(() => {});
      await client.query("DELETE FROM users WHERE id = $1", [o.userId]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

test("1+6. normal workflow New→…→Completed: each step persists, terminal releases table atomically, one notification+event per step", async () => {
  fx.t1 = await freshTable(fx.A.restId);
  fx.o1 = await createOrder(fx.A, fx.t1);
  assert.equal(await tableStatus(fx.t1.id), "Occupied", "creation occupies the table");

  const socket = await connectOwnerSocket(fx.A.token);
  try {
    const collecting = collectStatus(socket, fx.o1.id, 4000);
    for (const status of ["Preparing", "Ready", "Served"]) {
      const r = await patchStatus(fx.A.token, fx.o1.id, status);
      assert.equal(r.status, 200, `advance to ${status}: ${r.status} ${r.text.slice(0, 200)}`);
      assert.equal(r.json.data.status, status);
    }
    const done = await patchStatus(fx.A.token, fx.o1.id, "Completed", { paymentMethod: "Cash", paymentStatus: "Paid" });
    assert.equal(done.status, 200, `complete: ${done.status} ${done.text.slice(0, 200)}`);
    assert.equal(done.json.data.status, "Completed");

    const events = await collecting;
    assert.deepEqual(events, ["Preparing", "Ready", "Served", "Completed"], "exactly one order:status per real transition");
  } finally {
    socket.close();
  }

  const row = await dbOrder(fx.o1.id);
  assert.equal(row.status, "Completed");
  assert.ok(row.completedAt, "completedAt must be stamped on completion");
  assert.equal(row.paymentMethod, "Cash");
  assert.equal(row.paymentStatus, "Paid");
  assert.equal(await tableStatus(fx.t1.id), "Available", "completion releases the table");
  assert.equal(await notifCount(fx.o1.id), 4, "one ORDER_STATUS notification per transition");
  fx.o1CompletedAt = row.completedAt;
});

test("2. same-status PATCH is a pure no-op: no duplicate notification or event", async () => {
  fx.t2 = await freshTable(fx.A.restId);
  fx.o2 = await createOrder(fx.A, fx.t2);

  const first = await patchStatus(fx.A.token, fx.o2.id, "Preparing");
  assert.equal(first.status, 200);
  assert.equal(await notifCount(fx.o2.id), 1);

  const socket = await connectOwnerSocket(fx.A.token);
  try {
    const collecting = collectStatus(socket, fx.o2.id, 2000);
    const again = await patchStatus(fx.A.token, fx.o2.id, "Preparing");
    assert.equal(again.status, 200, `same-status replay: ${again.status}`);
    assert.equal(again.json.data.status, "Preparing");
    const events = await collecting;
    assert.deepEqual(events, [], "same-status replay must not emit order:status");
  } finally {
    socket.close();
  }

  assert.equal(await notifCount(fx.o2.id), 1, "same-status replay must not add a notification");
  const row = await dbOrder(fx.o2.id);
  assert.equal(row.status, "Preparing");
  assert.equal(row.completedAt, null);
});

test("3. same-status Completed does not change completedAt or payment, adds no notification", async () => {
  const again = await patchStatus(fx.A.token, fx.o1.id, "Completed", { paymentMethod: "UPI", paymentStatus: "Unpaid" });
  assert.equal(again.status, 200, `completed replay: ${again.status}`);

  const row = await dbOrder(fx.o1.id);
  assert.equal(new Date(row.completedAt).getTime(), new Date(fx.o1CompletedAt).getTime(), "completedAt must be untouched by a replay");
  assert.equal(row.paymentMethod, "Cash", "replay must not overwrite the recorded payment method");
  assert.equal(row.paymentStatus, "Paid");
  assert.equal(await notifCount(fx.o1.id), 4, "replay must not add notifications");
  assert.equal(await tableStatus(fx.t1.id), "Available");
});

test("4+5. invalid transitions mutate neither order nor table (failed update never releases the table)", async () => {
  fx.t3 = await freshTable(fx.A.restId);
  fx.o3 = await createOrder(fx.A, fx.t3);
  assert.equal(await tableStatus(fx.t3.id), "Occupied");

  const skip = await patchStatus(fx.A.token, fx.o3.id, "Completed");
  assert.equal(skip.status, 400, `New→Completed skip: expected 400, got ${skip.status}`);

  const skip2 = await patchStatus(fx.A.token, fx.o3.id, "Ready");
  assert.equal(skip2.status, 400, `New→Ready skip: expected 400, got ${skip2.status}`);

  const row = await dbOrder(fx.o3.id);
  assert.equal(row.status, "New", "invalid transitions must not change the order");
  assert.equal(await tableStatus(fx.t3.id), "Occupied", "failed update must not release the table");
  assert.equal(await notifCount(fx.o3.id), 0);
});

test("6. Cancelled terminal state releases the table atomically; terminal states stay frozen", async () => {
  fx.t4 = await freshTable(fx.A.restId);
  fx.o4 = await createOrder(fx.A, fx.t4);

  const cancel = await patchStatus(fx.A.token, fx.o4.id, "Cancelled");
  assert.equal(cancel.status, 200, `cancel: ${cancel.status} ${cancel.text.slice(0, 200)}`);
  const row = await dbOrder(fx.o4.id);
  assert.equal(row.status, "Cancelled");
  assert.equal(row.completedAt, null);
  assert.equal(await tableStatus(fx.t4.id), "Available", "cancellation releases the table");
  assert.equal(await notifCount(fx.o4.id), 1);

  const reopen = await patchStatus(fx.A.token, fx.o4.id, "Preparing");
  assert.equal(reopen.status, 400, `reopen cancelled: expected 400, got ${reopen.status}`);

  const recancel = await patchStatus(fx.A.token, fx.o4.id, "Cancelled");
  assert.equal(recancel.status, 200, "same-status cancel replay is a no-op 200");
  assert.equal(await notifCount(fx.o4.id), 1, "cancel replay must not duplicate the notification");
});

test("7a. two concurrent identical advances collapse to one transition (one notification, one event)", async () => {
  fx.t5 = await freshTable(fx.A.restId);
  fx.o5 = await createOrder(fx.A, fx.t5);

  const socket = await connectOwnerSocket(fx.A.token);
  try {
    const collecting = collectStatus(socket, fx.o5.id, 2500);
    const [r1, r2] = await Promise.all([
      patchStatus(fx.A.token, fx.o5.id, "Preparing"),
      patchStatus(fx.A.token, fx.o5.id, "Preparing"),
    ]);
    assert.equal(r1.status, 200, `concurrent advance 1: ${r1.status}`);
    assert.equal(r2.status, 200, `concurrent advance 2 (idempotent replay): ${r2.status}`);
    const events = await collecting;
    assert.deepEqual(events, ["Preparing"], "exactly one order:status event for the single real transition");
  } finally {
    socket.close();
  }

  assert.equal((await dbOrder(fx.o5.id)).status, "Preparing");
  assert.equal(await notifCount(fx.o5.id), 1, "exactly one notification for the single real transition");
  assert.equal(await tableStatus(fx.t5.id), "Occupied");
});

test("7b. concurrent divergent advances (Preparing vs Cancelled) end consistent: Cancelled, table released, notifications == applied transitions", async () => {
  fx.t6 = await freshTable(fx.A.restId);
  fx.o6 = await createOrder(fx.A, fx.t6);

  const [prep, cancel] = await Promise.all([
    patchStatus(fx.A.token, fx.o6.id, "Preparing"),
    patchStatus(fx.A.token, fx.o6.id, "Cancelled"),
  ]);
  for (const r of [prep, cancel]) {
    assert.ok([200, 400].includes(r.status), `divergent advance must be 200 or 400, got ${r.status}`);
  }
  assert.equal(cancel.status, 200, "cancellation is valid from both New and Preparing, so it always applies");

  const row = await dbOrder(fx.o6.id);
  assert.equal(row.status, "Cancelled", "final state must be Cancelled regardless of serialization order");
  assert.equal(await tableStatus(fx.t6.id), "Available", "terminal state must have released the table exactly once");

  const applied = (prep.status === 200 ? 1 : 0) + 1; // +1 for the cancellation itself
  assert.equal(await notifCount(fx.o6.id), applied, "one notification per applied transition, none for rejected/no-op");
});

test("8. cross-restaurant status updates and reads stay isolated (404, no mutation)", async () => {
  const write = await patchStatus(fx.B.token, fx.o1.id, "Preparing");
  assert.equal(write.status, 404, `foreign write: expected 404, got ${write.status}`);

  const read = await api("GET", `/orders/${fx.o1.id}`, { token: fx.B.token });
  assert.equal(read.status, 404, `foreign read: expected 404, got ${read.status}`);

  const own = await api("GET", `/orders/${fx.o1.id}`, { token: fx.A.token });
  assert.equal(own.status, 200, "owning restaurant can still read its order");

  const row = await dbOrder(fx.o1.id);
  assert.equal(row.status, "Completed", "foreign attempts must not mutate the order");
  assert.equal(await notifCount(fx.o1.id), 4);
});
