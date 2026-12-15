import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import bcrypt from "bcrypt";
import { io as socketIo } from "socket.io-client";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 17 — live staff authentication + RBAC tests (isolated stack:
 * backend :3101 Brevo-disabled, database tabletap_test_audit):
 *   - Slug-scoped staff login (generic 401s, inactive/no-password/bogus
 *     slug indistinguishable), same email in two restaurants.
 *   - Route-level matrix: menu/tables mutating, reports, billing,
 *     plan-change, settings, staff management, admin.
 *   - Per-role order transitions (waiter/kitchen/cashier/manager).
 *   - Tenant isolation, plan-limit interplay under a manager token.
 *   - Deactivation + owner password-reset revoking REST & sockets;
 *     staff logout revocation; socket event delivery to kitchen staff.
 * No emails are sent (staff passwords are seeded/owner-set directly).
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const SOCKET_HOST = process.env.SOCKET_HOST ?? "http://localhost:3101";
const SECRET = process.env.JWT_SECRET;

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
const fx = { rests: [], staffIds: [], planIds: {} };
let seq = 700;

async function api(method, p, { body, auth, form } = {}) {
  const headers = {};
  if (auth) headers.Authorization = `Bearer ${auth}`;
  let payload;
  if (form) payload = form;
  else {
    headers["Content-Type"] = "application/json";
    payload = body === undefined ? undefined : JSON.stringify(body);
  }
  const res = await fetch(API + p, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

const future = (d) => new Date(Date.now() + d * 864e5);
const key32 = () => randomBytes(16).toString("hex");

async function seedRest(key, planKey = "FREE_TRIAL") {
  const userId = `p17user${key}_${suffix}`;
  const email = `p17${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,$4,'OWNER', now())",
    [userId, `P17 ${key}`, email, await bcrypt.hash("ownerpass123", 10)],
  );
  const restId = `p17rest${key}_${suffix}`;
  const slug = `p17-${key.toLowerCase()}-${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,\'Active\', now())',
    [restId, userId, `P17 ${key}`, slug],
  );
  await client.query(
    'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,\'TRIALING\', now(), $4)',
    [`p17sub${key}_${suffix}`, restId, fx.planIds[planKey], future(14)],
  );
  const login = await api("POST", "/auth/login", { body: { email, password: "ownerpass123" } });
  assert.equal(login.status, 200, login.text.slice(0, 200));
  const rec = { key, userId, email, restId, slug, ownerToken: login.json.data.token };
  fx.rests.push(rec);
  return rec;
}

async function seedStaff(rest, key, role, { password = "staffpass123", status = "Active", email = null } = {}) {
  seq += 1;
  const id = `p17staff${key}_${suffix}`;
  const staffEmail = email ?? `p17${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    'INSERT INTO staff (id, "restaurantId", name, email, role, status, "passwordHash", "tokenVersion", "updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,1, now())',
    [
      id, rest.restId, `P17 ${key}`, staffEmail, role, status,
      password ? await bcrypt.hash(password, 10) : null,
    ],
  );
  fx.staffIds.push(id);
  return { id, email: staffEmail, role };
}

async function staffLogin(rest, email, password) {
  return api("POST", "/auth/staff/login", {
    body: { restaurantSlug: rest.slug, email, password },
  });
}

async function seedTable(restId) {
  seq += 1;
  const id = `p17tbl${seq}_${suffix}`;
  const qrToken = `p17qr${seq}_${suffix}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,$3,4,$4,true,\'Available\', now())',
    [id, restId, seq, qrToken],
  );
  return { id, qrToken, number: seq };
}

async function seedOrder(restId, status) {
  seq += 1;
  const id = `p17ord${seq}_${suffix}`;
  await client.query(
    'INSERT INTO orders (id, "restaurantId", number, status, subtotal, tax, discount, total, "orderKey", "placedAt") VALUES ($1,$2,$3,$4,100,0,0,100,$5, now())',
    [id, restId, seq, status, `p17key${seq}${suffix}`.padEnd(32, "x")],
  );
  return id;
}

function connectSocket(token) {
  return new Promise((resolve) => {
    const socket = socketIo(SOCKET_HOST, {
      transports: ["websocket"],
      reconnection: false,
      auth: { token },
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

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set");
  for (const key of ["FREE_TRIAL", "BASIC", "PRO"]) {
    const plan = await client.query("SELECT id FROM plans WHERE key = $1", [key]);
    assert.equal(plan.rows.length, 1, `${key} plan must exist`);
    fx.planIds[key] = plan.rows[0].id;
  }
  const col = await client.query(
    "SELECT count(*)::int n FROM information_schema.columns WHERE table_name='staff' AND column_name='passwordHash'",
  );
  assert.equal(col.rows[0].n, 1, "staff credentials migration must be applied to the TEST database");

  fx.r1 = await seedRest("R1");
  fx.manager = await seedStaff(fx.r1, "MGR", "Manager");
  fx.waiter = await seedStaff(fx.r1, "WAI", "Waiter");
  fx.kitchen = await seedStaff(fx.r1, "KIT", "Kitchen Staff");
  fx.cashier = await seedStaff(fx.r1, "CAS", "Cashier");
  fx.inactive = await seedStaff(fx.r1, "INA", "Waiter", { status: "Inactive" });
  fx.nopassword = await seedStaff(fx.r1, "NOP", "Waiter", { password: null });

  fx.r2 = await seedRest("R2");
  // Same email as R1's waiter, different restaurant + password.
  fx.waiter2 = await seedStaff(fx.r2, "WAI2", "Waiter", {
    email: fx.waiter.email,
    password: "secondpass123",
  });
});

test.after(async () => {
  try {
    for (const rest of fx.rests) {
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM staff WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM plan_change_requests WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [rest.restId]).catch(() => {});
      await client.query("DELETE FROM users WHERE id = $1", [rest.userId]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

test("staff login: correct credentials work; every failure is the same generic 401", async () => {
  const ok = await staffLogin(fx.r1, fx.waiter.email, "staffpass123");
  assert.equal(ok.status, 200, ok.text.slice(0, 200));
  fx.waiterToken = ok.json.data.token;
  assert.equal(ok.json.data.staff.kind, "staff");
  assert.equal(ok.json.data.staff.staffRole, "WAITER");

  const me = await api("GET", "/auth/me", { auth: fx.waiterToken });
  assert.equal(me.status, 200);
  assert.equal(me.json.data.kind, "staff");
  assert.equal(me.json.data.staffRole, "WAITER");

  const failures = [
    await staffLogin(fx.r1, fx.waiter.email, "wrongpassword"),
    await staffLogin(fx.r1, fx.inactive.email, "staffpass123"),
    await staffLogin(fx.r1, fx.nopassword.email, "staffpass123"),
    await api("POST", "/auth/staff/login", { body: { restaurantSlug: "no-such-place", email: fx.waiter.email, password: "staffpass123" } }),
    await staffLogin(fx.r1, "nobody@test.local", "staffpass123"),
  ];
  for (const f of failures) {
    assert.equal(f.status, 401);
    assert.equal(f.json?.message, "Invalid email or password", "no factor may be revealed");
  }
});

test("same staff email in two restaurants works per-slug with distinct passwords", async () => {
  const r2login = await staffLogin(fx.r2, fx.waiter.email, "secondpass123");
  assert.equal(r2login.status, 200);
  fx.waiter2Token = r2login.json.data.token;
  const me = await api("GET", "/auth/me", { auth: fx.waiter2Token });
  assert.equal(me.json.data.restaurantId, fx.r2.restId);

  const cross = await staffLogin(fx.r2, fx.waiter.email, "staffpass123");
  assert.equal(cross.status, 401, "R1 password must not work under R2 slug");
});

test("route matrix: waiter/kitchen/cashier/manager boundaries", async () => {
  const mgrLogin = await staffLogin(fx.r1, fx.manager.email, "staffpass123");
  fx.managerToken = mgrLogin.json.data.token;
  const kitLogin = await staffLogin(fx.r1, fx.kitchen.email, "staffpass123");
  fx.kitchenToken = kitLogin.json.data.token;
  const casLogin = await staffLogin(fx.r1, fx.cashier.email, "staffpass123");
  fx.cashierToken = casLogin.json.data.token;

  // WAITER denials + allowances
  assert.equal((await api("GET", "/tables", { auth: fx.waiterToken })).status, 200);
  assert.equal((await api("POST", "/tables", { auth: fx.waiterToken, body: { number: 881, capacity: 2 } })).status, 403);
  assert.equal((await api("GET", "/reports", { auth: fx.waiterToken })).status, 403);
  assert.equal((await api("GET", "/subscription", { auth: fx.waiterToken })).status, 403);
  assert.equal((await api("GET", "/staff", { auth: fx.waiterToken })).status, 403);
  assert.equal((await api("GET", "/admin/restaurants", { auth: fx.waiterToken })).status, 403);

  const orderBody = { items: [{ name: "Matrix Dish", price: 100, quantity: 1 }], orderKey: key32() };
  const waiterOrder = await api("POST", "/orders", { auth: fx.waiterToken, body: orderBody });
  assert.equal(waiterOrder.status, 201, waiterOrder.text.slice(0, 200));

  // KITCHEN denials
  assert.equal((await api("POST", "/orders", { auth: fx.kitchenToken, body: { items: [{ name: "K", price: 1, quantity: 1 }], orderKey: key32() } })).status, 403);
  assert.equal((await api("GET", "/tables", { auth: fx.kitchenToken })).status, 403);
  assert.equal((await api("GET", "/orders", { auth: fx.kitchenToken })).status, 200);

  // CASHIER: can create orders, cannot see reports
  const cashOrder = await api("POST", "/orders", { auth: fx.cashierToken, body: { items: [{ name: "Cash Dish", price: 10, quantity: 1 }], orderKey: key32() } });
  assert.equal(cashOrder.status, 201);
  assert.equal((await api("GET", "/reports", { auth: fx.cashierToken })).status, 403);

  // MANAGER: ops allowed, owner-only surfaces denied
  const fd = new FormData();
  fd.append("name", "Manager Dish");
  fd.append("category", "Main Course");
  fd.append("price", "150");
  const mgrMenu = await api("POST", "/menu", { auth: fx.managerToken, form: fd });
  assert.equal(mgrMenu.status, 201, mgrMenu.text.slice(0, 200));
  assert.equal((await api("GET", "/reports", { auth: fx.managerToken })).status, 200);
  assert.equal((await api("POST", "/staff", { auth: fx.managerToken, body: { name: "X", email: "x@test.local", role: "Waiter" } })).status, 403);
  assert.equal((await api("POST", "/subscription/request-change", { auth: fx.managerToken, body: { planKey: "BASIC" } })).status, 403);
  assert.equal((await api("PUT", "/restaurants/me/settings", { auth: fx.managerToken, body: { settings: { taxRate: 0.05 } } })).status, 403);
  assert.equal((await api("PUT", "/restaurants/me", { auth: fx.managerToken, body: { name: "Nope" } })).status, 403);

  // Owner retains full access (spot checks)
  assert.equal((await api("GET", "/reports", { auth: fx.r1.ownerToken })).status, 200);
  assert.equal((await api("GET", "/staff", { auth: fx.r1.ownerToken })).status, 200);
});

test("per-role order transitions are enforced by the service", async () => {
  const move = (token, id, status) =>
    api("PATCH", `/orders/${id}/status`, { auth: token, body: { status } });

  // KITCHEN: New→Preparing→Ready allowed; Ready→Served denied.
  const o1 = await seedOrder(fx.r1.restId, "New");
  assert.equal((await move(fx.kitchenToken, o1, "Preparing")).status, 200);
  assert.equal((await move(fx.kitchenToken, o1, "Ready")).status, 200);
  assert.equal((await move(fx.kitchenToken, o1, "Served")).status, 403);

  // WAITER: Ready→Served allowed; New→Cancelled allowed; Preparing cancel denied.
  assert.equal((await move(fx.waiterToken, o1, "Served")).status, 200);
  const o2 = await seedOrder(fx.r1.restId, "New");
  assert.equal((await move(fx.waiterToken, o2, "Cancelled")).status, 200);
  const o3 = await seedOrder(fx.r1.restId, "Preparing");
  assert.equal((await move(fx.waiterToken, o3, "Cancelled")).status, 403);

  // CASHIER: Served→Completed allowed (with payment method), Ready→Served denied.
  const o4 = await seedOrder(fx.r1.restId, "Ready");
  assert.equal((await move(fx.cashierToken, o4, "Served")).status, 403);
  const done = await api("PATCH", `/orders/${o1}/status`, {
    auth: fx.cashierToken,
    body: { status: "Completed", paymentMethod: "Cash" },
  });
  assert.equal(done.status, 200, done.text.slice(0, 200));

  // MANAGER: unrestricted valid moves.
  const o5 = await seedOrder(fx.r1.restId, "New");
  assert.equal((await move(fx.managerToken, o5, "Preparing")).status, 200);
  assert.equal((await move(fx.managerToken, o5, "Cancelled")).status, 200);
});

test("tenant isolation: staff only ever see their own restaurant's data", async () => {
  const mine = await seedOrder(fx.r1.restId, "New");
  await seedOrder(fx.r2.restId, "New");
  const list = await api("GET", "/orders", { auth: fx.waiterToken });
  assert.equal(list.status, 200);
  const ids = list.json.data.map((o) => o.id);
  assert.ok(ids.includes(mine));
  const foreign = await client.query('SELECT id FROM orders WHERE "restaurantId" = $1', [fx.r2.restId]);
  for (const row of foreign.rows) assert.ok(!ids.includes(row.id), "foreign order leaked");
});

test("owner-set password: waiter self-service denied; owner reset revokes old token", async () => {
  const selfSet = await api("POST", `/staff/${fx.waiter.id}/password`, {
    auth: fx.waiterToken,
    body: { password: "selfsetpass123" },
  });
  assert.equal(selfSet.status, 403);

  const reset = await api("POST", `/staff/${fx.waiter.id}/password`, {
    auth: fx.r1.ownerToken,
    body: { password: "rotatedpass123" },
  });
  assert.equal(reset.status, 200, reset.text.slice(0, 200));
  assert.equal(reset.json.data.passwordHash, undefined, "hash must never be returned");

  assert.equal((await api("GET", "/orders", { auth: fx.waiterToken })).status, 401, "pre-reset token revoked");
  assert.equal((await staffLogin(fx.r1, fx.waiter.email, "staffpass123")).status, 401);
  const relogin = await staffLogin(fx.r1, fx.waiter.email, "rotatedpass123");
  assert.equal(relogin.status, 200);
  fx.waiterToken = relogin.json.data.token;
});

test("deactivation revokes REST + severes live socket; deleted staff token dies", async () => {
  const floater = await seedStaff(fx.r1, "FLT", "Kitchen Staff");
  const login = await staffLogin(fx.r1, floater.email, "staffpass123");
  assert.equal(login.status, 200);
  const token = login.json.data.token;

  const conn = await connectSocket(token);
  assert.ok(conn.ok, `kitchen floater socket should connect: ${conn.error}`);
  const disconnected = new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 5000);
    conn.socket.on("disconnect", () => { clearTimeout(t); resolve(true); });
  });

  const deactivate = await api("PATCH", `/staff/${floater.id}/status`, {
    auth: fx.r1.ownerToken,
    body: { status: "Inactive" },
  });
  assert.equal(deactivate.status, 200);
  assert.equal(await disconnected, true, "deactivation must sever the live socket");
  assert.equal((await api("GET", "/orders", { auth: token })).status, 401);
  assert.equal((await connectSocket(token)).ok, false, "reconnect with revoked token must fail");

  await client.query("DELETE FROM staff WHERE id = $1", [floater.id]);
  const gone = await connectSocket(token);
  assert.equal(gone.ok, false);
});

test("staff logout revokes own sessions", async () => {
  const login = await staffLogin(fx.r1, fx.cashier.email, "staffpass123");
  assert.equal(login.status, 200);
  const token = login.json.data.token;
  assert.equal((await api("GET", "/orders", { auth: token })).status, 200);
  assert.equal((await api("POST", "/auth/logout", { auth: token })).status, 200);
  assert.equal((await api("GET", "/orders", { auth: token })).status, 401);
});

test("kitchen staff receives order:new for a public QR order in their restaurant only", async () => {
  const table = await seedTable(fx.r1.restId);
  const itemId = `p17item_${suffix}`;
  await client.query(
    'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,\'Socket Dish\',\'Main Course\',100,true, now())',
    [itemId, fx.r1.restId],
  );
  const conn = await connectSocket(fx.kitchenToken);
  assert.ok(conn.ok, conn.error);
  const got = new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 5000);
    conn.socket.once("order:new", (p) => { clearTimeout(t); resolve(p); });
  });
  const placed = await api("POST", `/public/qr/${table.qrToken}/orders`, {
    body: { items: [{ menuItemId: itemId, quantity: 1 }], orderKey: randomBytes(16).toString("hex") },
  });
  assert.equal(placed.status, 201, placed.text.slice(0, 200));
  const payload = await got;
  assert.ok(payload, "kitchen staff socket must receive order:new");
  conn.socket.close();
});

test("plan limits still bind staff creation (manager at trial table limit → 403 code)", async () => {
  const r3 = await seedRest("R3");
  const mgr = await seedStaff(r3, "MGR3", "Manager");
  for (let i = 0; i < 5; i++) await seedTable(r3.restId);
  const login = await staffLogin(r3, mgr.email, "staffpass123");
  assert.equal(login.status, 200);
  seq += 1;
  const res = await api("POST", "/tables", {
    auth: login.json.data.token,
    body: { number: seq, capacity: 2 },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json?.code, "PLAN_LIMIT_REACHED");
});
