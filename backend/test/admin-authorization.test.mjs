import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import "dotenv/config";

/**
 * Regression tests for the Super Admin authorization fixes.
 *
 * Runs against a *live* backend (http://localhost:3001) and the real
 * Postgres database. Start the backend first:
 *
 *   cd backend && npm run dev   (or `node dist/server.js`)
 *
 * Then:
 *
 *   node --test test/admin-authorization.test.mjs
 *
 * Every test creates isolated rows with a unique suffix and removes them
 * when it finishes, so the suite is safe to re-run. Pre-existing records
 * (including the configured Super Admin's own OWNER account and its
 * restaurant) are never modified.
 *
 * Coverage (requirement D):
 *  1. Signup using ADMIN_EMAIL is rejected (403).
 *  2. Email comparison is case-insensitive.
 *  3. Normal owner signup still works.
 *  4. Configured Super Admin can access admin APIs even when the JWT's
 *     associated restaurant is suspended.
 *  5. Ordinary suspended owner remains blocked (login + authenticated calls).
 *  6. Ordinary owner receives 403 from admin APIs.
 *  7. Missing ADMIN_EMAIL fails securely (requireSuperAdmin → 503).
 *  8. Existing owner and Super Admin behavior remains compatible.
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
const SECRET = process.env.JWT_SECRET;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
if (!SECRET) {
  console.error("JWT_SECRET is not set in backend/.env — cannot run this test.");
  process.exit(1);
}
if (!ADMIN_EMAIL) {
  console.error("ADMIN_EMAIL is not set in backend/.env — cannot run this test.");
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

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

function mintJwt(id, email, role = "OWNER") {
  return jwt.sign({ id, name: "Test", email, role }, SECRET, {
    expiresIn: "5m",
  });
}

function suffix() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Rows created by a single test, removed by that same test's finally block.
function track() {
  return { userIds: [], restaurantIds: [], emails: [] };
}

async function cleanup(t) {
  for (const restId of t.restaurantIds) {
    await client.query(
      'DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId"=$1)',
      [restId],
    ).catch(() => {});
    await client.query('DELETE FROM orders WHERE "restaurantId"=$1', [restId]).catch(() => {});
    await client.query('DELETE FROM subscriptions WHERE "restaurantId"=$1', [restId]).catch(() => {});
    await client.query('DELETE FROM menu_items WHERE "restaurantId"=$1', [restId]).catch(() => {});
    await client.query('DELETE FROM tables WHERE "restaurantId"=$1', [restId]).catch(() => {});
    await client.query('DELETE FROM restaurants WHERE id=$1', [restId]).catch(() => {});
  }
  for (const uid of t.userIds) {
    await client.query(
      'DELETE FROM otp_verifications WHERE email IN (SELECT email FROM users WHERE id=$1)',
      [uid],
    ).catch(() => {});
    await client.query(
      'DELETE FROM pending_users WHERE email IN (SELECT email FROM users WHERE id=$1)',
      [uid],
    ).catch(() => {});
    await client.query('DELETE FROM users WHERE id=$1', [uid]).catch(() => {});
  }
  for (const email of t.emails) {
    await client.query('DELETE FROM pending_users WHERE email=$1', [email]).catch(() => {});
    await client.query('DELETE FROM otp_verifications WHERE email=$1', [email]).catch(() => {});
    await client.query('DELETE FROM users WHERE email=$1', [email]).catch(() => {});
  }
}

/** Insert an owner + restaurant directly (bypasses the OTP signup flow). */
async function seedOwner(tag, email, password, status = "Active") {
  const uid = "authtest" + tag + "_" + suffix();
  const restId = "authrest" + tag + "_" + suffix();
  const passwordHash = await bcrypt.hash(password, 10);
  await client.query(
    'INSERT INTO users (id, name, email, password, role, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())',
    [uid, "Test " + tag, email, passwordHash, "OWNER"],
  );
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())',
    [restId, uid, "Test " + tag, "test-" + tag.toLowerCase() + "-" + suffix(), status],
  );
  return { uid, restId, email };
}

// Resolve the real Super Admin's user id (existing OWNER account, never modified).
let adminUid;
test.before(async () => {
  await client.connect();
  const row = await client.query(
    "SELECT id FROM users WHERE LOWER(email)=LOWER($1)",
    [ADMIN_EMAIL],
  );
  assert.equal(row.rows.length, 1, "ADMIN_EMAIL must belong to an existing user");
  adminUid = row.rows[0].id;
});

test.after(async () => {
  await client.end();
});

// ── 1. Signup using ADMIN_EMAIL is rejected ──────────────────────────────

test("signup using ADMIN_EMAIL is rejected (403)", async () => {
  const t = track();
  try {
    const res = await api("POST", "/auth/signup", {
      body: {
        name: "Attacker",
        restaurantName: "Attacker Restaurant",
        email: ADMIN_EMAIL,
        password: "password123",
      },
    });
    assert.equal(
      res.status,
      403,
      "signup with ADMIN_EMAIL should be refused with 403, got " + res.status,
    );
  } finally {
    await cleanup(t);
  }
});

// ── 2. Email comparison is case-insensitive ──────────────────────────────

test("signup using ADMIN_EMAIL in a different case is rejected (403)", async () => {
  const t = track();
  const upper = ADMIN_EMAIL.toUpperCase();
  try {
    const res = await api("POST", "/auth/signup", {
      body: {
        name: "Attacker",
        restaurantName: "Attacker Restaurant",
        email: upper,
        password: "password123",
      },
    });
    assert.equal(
      res.status,
      403,
      "signup with upper-cased ADMIN_EMAIL should be refused with 403, got " +
        res.status,
    );
  } finally {
    await cleanup(t);
  }
});

// ── 3. Normal owner signup still works ───────────────────────────────────

test("normal owner signup still works (201)", async () => {
  const t = track();
  const email = "normal-" + suffix() + "@test.local";
  try {
    const res = await api("POST", "/auth/signup", {
      body: {
        name: "Normal Owner",
        restaurantName: "Normal Restaurant",
        email,
        password: "password123",
      },
    });
    assert.equal(res.status, 201, "normal signup should succeed, got " + res.status);
    t.emails.push(email);
  } finally {
    await cleanup(t);
  }
});

// ── 4. Super Admin can access admin APIs despite a suspended restaurant ──

test(
  "Super Admin accesses /api/admin/restaurants → 200 even when the JWT's restaurant is suspended",
  async () => {
    const t = track();
    // A test-owned restaurant that IS suspended. The JWT below claims the
    // Super Admin email but this test owner's id, so it exercises the
    // authenticate() Super Admin bypass (suspension check skipped) without
    // touching the real Super Admin's restaurant record.
    const { uid, restId } = await seedOwner("suspended", "suspended-" + suffix() + "@test.local", "password123", "Suspended");
    t.userIds.push(uid);
    t.restaurantIds.push(restId);

    const tok = mintJwt(uid, ADMIN_EMAIL, "OWNER");
    const res = await api("GET", "/admin/restaurants", { auth: tok });
    assert.equal(
      res.status,
      200,
      "Super Admin should access admin APIs despite suspension, got " +
        res.status,
    );
  },
);

// ── 5. Ordinary suspended owner remains blocked ──────────────────────────

test("ordinary suspended owner is blocked from login and authenticated calls (403)", async () => {
  const t = track();
  const { uid, restId, email } = await seedOwner(
    "suspended-owner",
    "suspowner-" + suffix() + "@test.local",
    "password123",
    "Suspended",
  );
  t.userIds.push(uid);
  t.restaurantIds.push(restId);

  // LoginUser's suspension gate: correct password, but suspended → 403.
  const login = await api("POST", "/auth/login", {
    body: { email, password: "password123" },
  });
  assert.equal(
    login.status,
    403,
    "suspended ordinary owner login should be 403, got " + login.status,
  );

  // authenticate() gate: a valid JWT for a suspended owner → 403.
  const tok = mintJwt(uid, email, "OWNER");
  const orders = await api("GET", "/orders", { auth: tok });
  assert.equal(
    orders.status,
    403,
    "suspended ordinary owner /orders should be 403, got " + orders.status,
  );
});

// ── 6. Ordinary owner receives 403 from admin APIs ───────────────────────

test("ordinary (Active) owner receives 403 from admin APIs", async () => {
  const t = track();
  const { uid, restId, email } = await seedOwner(
    "ordinary",
    "ordinary-" + suffix() + "@test.local",
    "password123",
    "Active",
  );
  t.userIds.push(uid);
  t.restaurantIds.push(restId);

  const tok = mintJwt(uid, email, "OWNER");
  const res = await api("GET", "/admin/restaurants", { auth: tok });
  assert.equal(
    res.status,
    403,
    "ordinary owner /admin/restaurants should be 403, got " + res.status,
  );
});

// ── 7. Missing ADMIN_EMAIL fails securely (requireSuperAdmin → 503) ──────

test("missing ADMIN_EMAIL makes requireSuperAdmin fail closed (503)", async () => {
  // Import the compiled middleware so no live server or DB is required.
  const { requireSuperAdmin } = await import("../dist/middlewares/requireSuperAdmin.js");

  const previous = process.env.ADMIN_EMAIL;
  try {
    delete process.env.ADMIN_EMAIL;

    let captured = null;
    const req = { user: { email: ADMIN_EMAIL }, path: "/api/admin/restaurants" };
    const res = {};
    const next = (err) => {
      captured = err;
    };

    requireSuperAdmin(req, res, next);

    assert.ok(captured, "requireSuperAdmin should report an error");
    assert.equal(captured.status, 503, "expected 503 when ADMIN_EMAIL is missing");
    assert.ok(
      /admin access is not configured/i.test(captured.message),
      "message should describe missing admin config, got: " + captured.message,
    );
  } finally {
    process.env.ADMIN_EMAIL = previous;
  }
});

// ── 8. Existing owner and Super Admin behavior remains compatible ────────

test("existing owner and Super Admin remain compatible", async () => {
  const t = track();

  // 8a. A normal owner can log in and call /orders.
  const ownerEmail = "compat-" + suffix() + "@test.local";
  const { uid, restId } = await seedOwner(
    "compat-login",
    ownerEmail,
    "password123",
    "Active",
  );
  t.userIds.push(uid);
  t.restaurantIds.push(restId);

  const login = await api("POST", "/auth/login", {
    body: { email: ownerEmail, password: "password123" },
  });
  assert.equal(login.status, 200, "compat owner login should succeed");

  const orders = await api("GET", "/orders", { auth: login.json.data.token });
  assert.equal(orders.status, 200, "compat owner /orders should succeed");

  // 8b. The configured Super Admin can access admin APIs and /auth/me.
  const adminTok = mintJwt(adminUid, ADMIN_EMAIL, "OWNER");
  const adminList = await api("GET", "/admin/restaurants", { auth: adminTok });
  assert.equal(
    adminList.status,
    200,
    "Super Admin /admin/restaurants should succeed",
  );
  const me = await api("GET", "/auth/me", { auth: adminTok });
  assert.equal(me.status, 200, "Super Admin /auth/me should succeed");
});
