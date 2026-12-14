import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { io as socketIo } from "socket.io-client";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 7C — Socket.IO authorization & tenant isolation (live server):
 *   1. Valid owner connects and is seated only in their own restaurant room.
 *   2. Auth-payload token (handshake.auth) is honored.
 *   3. Suspended owner is rejected at handshake (mirrors REST gate).
 *   4. Expired subscriptions (past endsAt, and EXPIRED status) are rejected.
 *   5. Invalid, expired, and missing JWTs are rejected.
 *   6. The configured super admin (ADMIN_EMAIL claim) is exempt from the
 *      suspension gate, mirroring REST authenticate.
 *   7. A client cannot join another restaurant's room; tenant isolation
 *      holds for live events. Reconnect with a fresh token works.
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101):
 *   node --test test/phase7c-socket-security.test.mjs
 * Fixtures are synthetic (p7c-prefixed) and removed in test.after.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const SOCKET_HOST = process.env.SOCKET_HOST ?? "http://localhost:3101";
const SECRET = process.env.JWT_SECRET;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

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
  if (!ADMIN_EMAIL) throw new Error("ADMIN_EMAIL must be set in backend/.env for Phase 7C tests.");
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const fx = {};
let tableSeq = 0;

async function api(method, path, { body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

function mint(claims, opts = {}) {
  return jwt.sign(claims, SECRET, { expiresIn: "10m", ...opts });
}

async function seedOwner(key, { restStatus = "Active", sub } = {}) {
  const userId = `p7cuser${key}_${suffix}`;
  const email = `p7c${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now())",
    [userId, `P7C ${key}`, email],
  );
  const restId = `p7crest${key}_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())',
    [restId, userId, `P7C ${key} ${suffix}`, `p7c-${key.toLowerCase()}-${suffix}`, restStatus],
  );
  if (sub) {
    await client.query(
      'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,$4,$5,$6)',
      [
        `p7csub${key}_${suffix}`, restId, fx.planId,
        sub.status, new Date(Date.now() - 864e5), sub.endsAt,
      ],
    );
  }
  const token = mint({ id: userId, name: `P7C ${key}`, email, role: "OWNER" });
  return { userId, email, restId, token };
}

async function freshTable(rest) {
  tableSeq += 1;
  const id = `p7ctbl${tableSeq}_${suffix}`;
  const qrToken = `p7cqr${tableSeq}_${suffix}_${randomBytes(4).toString("hex")}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,$3,4,$4,true,\'Available\', now())',
    [id, rest.restId, 80 + tableSeq, qrToken],
  );
  return { id, qrToken };
}

async function seedItem(rest, key) {
  const id = `p7citem${key}_${suffix}`;
  await client.query(
    'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,$3,\'Food\',100,true, now())',
    [id, rest.restId, `P7C Dish ${key}`],
  );
  return id;
}

async function placePublicOrder(table, itemId) {
  const orderKey = randomBytes(16).toString("hex");
  const res = await api("POST", `/public/qr/${table.qrToken}/orders`, {
    body: { items: [{ menuItemId: itemId, quantity: 1 }], orderKey },
  });
  assert.equal(res.status, 201, `public order: ${res.status} ${res.text.slice(0, 200)}`);
  const row = await client.query('SELECT id FROM orders WHERE "orderKey" = $1', [orderKey]);
  assert.equal(row.rows.length, 1);
  return row.rows[0].id;
}

function connect(opts) {
  return new Promise((resolve) => {
    const socket = socketIo(SOCKET_HOST, {
      transports: ["websocket"],
      reconnection: false,
      ...opts,
    });
    const timer = setTimeout(() => {
      socket.close();
      resolve({ ok: false, error: "timeout", socket: null });
    }, 6000);
    socket.on("connect", () => { clearTimeout(timer); resolve({ ok: true, socket }); });
    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      resolve({ ok: false, error: err.message, socket: null });
    });
  });
}

const viaHeader = (token) => ({ extraHeaders: { Authorization: `Bearer ${token}` } });
const viaAuth = (token) => ({ auth: { token } });

function waitEvent(socket, event, ms = 5000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    socket.once(event, (payload) => { clearTimeout(timer); resolve(payload); });
  });
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set in .env");

  const plan = await client.query("SELECT id FROM plans WHERE key = 'FREE_TRIAL'");
  assert.equal(plan.rows.length, 1, "FREE_TRIAL plan must exist");
  fx.planId = plan.rows[0].id;

  const future = new Date(Date.now() + 14 * 864e5);
  const past = new Date(Date.now() - 864e5);
  fx.A = await seedOwner("A", { sub: { status: "TRIALING", endsAt: future } });
  fx.B = await seedOwner("B", { sub: { status: "TRIALING", endsAt: future } });
  fx.S = await seedOwner("S", { restStatus: "Suspended", sub: { status: "TRIALING", endsAt: future } });
  fx.E1 = await seedOwner("E1", { sub: { status: "ACTIVE", endsAt: past } });
  fx.E2 = await seedOwner("E2", { sub: { status: "EXPIRED", endsAt: future } });

  fx.itemA = await seedItem(fx.A, "A");
  fx.itemB = await seedItem(fx.B, "B");
  fx.itemS = await seedItem(fx.S, "S");
});

test.after(async () => {
  try {
    for (const o of [fx.A, fx.B, fx.S, fx.E1, fx.E2]) {
      if (!o?.restId) continue;
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [o.restId]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [o.restId]).catch(() => {});
      await client.query("DELETE FROM users WHERE id = $1", [o.userId]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

test("1+7. valid owners join only their own room; client room-join attempts cannot cross tenants", async () => {
  const a = await connect(viaHeader(fx.A.token));
  const b = await connect(viaHeader(fx.B.token));
  assert.ok(a.ok, "owner A socket should connect");
  assert.ok(b.ok, "owner B socket should connect");

  try {
    // A tries to join B's room by emitting join events — server has no such
    // handler and membership is server-derived, so this must be inert.
    a.socket.emit("join", `restaurant:${fx.B.restId}`);
    a.socket.emit("joinRoom", `restaurant:${fx.B.restId}`);

    const gotA = waitEvent(a.socket, "order:new");
    const gotBforA = waitEvent(b.socket, "order:new");
    const tA = await freshTable(fx.A);
    const orderIdA = await placePublicOrder(tA, fx.itemA);
    const payloadA = await gotA;
    assert.ok(payloadA, "A must receive its own order:new");
    assert.equal(payloadA.id, orderIdA);
    assert.equal(await gotBforA, null, "B must not receive A's order:new");

    const gotB = waitEvent(b.socket, "order:new");
    const gotAforB = waitEvent(a.socket, "order:new");
    const tB = await freshTable(fx.B);
    const orderIdB = await placePublicOrder(tB, fx.itemB);
    const payloadB = await gotB;
    assert.ok(payloadB, "B must receive its own order:new");
    assert.equal(payloadB.id, orderIdB);
    assert.equal(await gotAforB, null, "A must not receive B's order:new despite join attempts");
  } finally {
    a.socket.close();
    b.socket.close();
  }
});

test("2. handshake auth-payload token is honored (connects and receives events)", async () => {
  const a = await connect(viaAuth(fx.A.token));
  assert.ok(a.ok, "auth-payload connection should succeed: " + a.error);
  try {
    const got = waitEvent(a.socket, "order:new");
    const t = await freshTable(fx.A);
    const orderId = await placePublicOrder(t, fx.itemA);
    const payload = await got;
    assert.ok(payload, "auth-connected owner must receive order:new");
    assert.equal(payload.id, orderId);
  } finally {
    a.socket.close();
  }
});

test("3. suspended owner is rejected at handshake", async () => {
  const s = await connect(viaHeader(fx.S.token));
  assert.equal(s.ok, false, "suspended owner must not connect");
});

test("4. expired subscriptions are rejected (past endsAt, and EXPIRED status)", async () => {
  const e1 = await connect(viaHeader(fx.E1.token));
  assert.equal(e1.ok, false, "past-endsAt subscription must not connect");

  const e2 = await connect(viaHeader(fx.E2.token));
  assert.equal(e2.ok, false, "EXPIRED-status subscription must not connect");
});

test("5. invalid, expired, and missing JWTs are rejected", async () => {
  const garbage = await connect(viaHeader("not-a-real-jwt"));
  assert.equal(garbage.ok, false, "garbage token must not connect");

  const expired = mint(
    { id: fx.A.userId, name: "P7C A", email: fx.A.email, role: "OWNER" },
    { expiresIn: "-10s" },
  );
  const exp = await connect(viaHeader(expired));
  assert.equal(exp.ok, false, "expired JWT must not connect");

  const none = await connect({});
  assert.equal(none.ok, false, "missing credentials must not connect");
});

test("6. super-admin claim is exempt from the suspension gate at the socket handshake", async () => {
  const adminToken = mint({ id: fx.S.userId, name: "Operator", email: ADMIN_EMAIL, role: "OWNER" });
  const adm = await connect(viaHeader(adminToken));
  assert.ok(adm.ok, "super-admin socket should connect despite suspension: " + adm.error);
  adm.socket.close();

  // Phase 12: suspended restaurants no longer accept PUBLIC customer
  // orders (owner fx.S is not the ADMIN_EMAIL owner, so no exemption on
  // the unauthenticated surface). Previously this test placed a public
  // order on S to prove room seating — that relied on the very bypass
  // Phase 12 closes, so seating is now covered by tests 1/2 (active
  // owners receive only their own events) and this test asserts the
  // new public-order rejection instead.
  const t = await freshTable(fx.S);
  const res = await api("POST", `/public/qr/${t.qrToken}/orders`, {
    body: { items: [{ menuItemId: fx.itemS, quantity: 1 }], orderKey: randomBytes(16).toString("hex") },
  });
  assert.equal(res.status, 403, `public order to a suspended restaurant must be rejected: ${res.status} ${res.text.slice(0, 200)}`);
});

test("7. reconnect with a freshly minted token connects and receives events", async () => {
  const first = await connect(viaHeader(fx.A.token));
  assert.ok(first.ok, "initial connect should succeed");
  first.socket.close();

  const fresh = mint({ id: fx.A.userId, name: "P7C A", email: fx.A.email, role: "OWNER" });
  const second = await connect(viaHeader(fresh));
  assert.ok(second.ok, "reconnect with fresh token should succeed: " + second.error);
  try {
    const got = waitEvent(second.socket, "order:new");
    const t = await freshTable(fx.A);
    const orderId = await placePublicOrder(t, fx.itemA);
    const payload = await got;
    assert.ok(payload, "reconnected owner must receive order:new");
    assert.equal(payload.id, orderId);
  } finally {
    second.socket.close();
  }
});
