import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { createHash } from "node:crypto";
import { io as socketIo } from "socket.io-client";
import "dotenv/config";

/**
 * PHASE 16 — live JWT session-revocation tests (isolated stack:
 * backend :3101 with Brevo disabled, database tabletap_test_audit;
 * requires the 20261215000000_add_user_token_version migration applied
 * to the TEST database only):
 *   1. Login token works; logout revokes it everywhere (REST 401,
 *      live socket severed, reconnect rejected).
 *   2. Password reset revokes all prior tokens; new login works.
 *   3. Deleted user's token → 401.
 *   4. Legacy no-`tv` token passes only while DB version is 1 (compat).
 *   5. Super-admin regression: legacy operator token still reaches admin.
 * No emails are sent (reset OTP row is seeded directly).
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const SOCKET_HOST = process.env.SOCKET_HOST ?? "http://localhost:3101";
const SECRET = process.env.JWT_SECRET;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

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
  if (!ADMIN_EMAIL) throw new Error("ADMIN_EMAIL must be set in backend/.env for Phase 16 tests.");
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const fx = {};

async function api(method, p, { body, auth } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const res = await fetch(API + p, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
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

function waitDisconnect(socket, ms = 5000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    socket.on("disconnect", () => { clearTimeout(timer); resolve(true); });
  });
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set");
  const col = await client.query(
    "SELECT count(*)::int n FROM information_schema.columns WHERE table_name='users' AND column_name='tokenVersion'",
  );
  assert.equal(col.rows[0].n, 1, "tokenVersion migration must be applied to the TEST database");

  const plan = await client.query("SELECT id FROM plans WHERE key = 'FREE_TRIAL'");
  fx.planId = plan.rows[0].id;

  fx.email = `p16main_${suffix}@test.local`;
  fx.userId = `p16user_${suffix}`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P16 Main',$2,$3,'OWNER', now())",
    [fx.userId, fx.email, await bcrypt.hash("password123", 10)],
  );
  fx.restId = `p16rest_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,\'P16 Rest\',$3,\'Active\', now())',
    [fx.restId, fx.userId, `p16-rest-${suffix}`],
  );
  await client.query(
    'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,\'TRIALING\', now(), $4)',
    [`p16sub_${suffix}`, fx.restId, fx.planId, new Date(Date.now() + 14 * 864e5)],
  );
});

test.after(async () => {
  try {
    await client.query("DELETE FROM used_reset_tokens WHERE email LIKE 'p16%@test.local'").catch(() => {});
    await client.query("DELETE FROM otp_verifications WHERE email LIKE 'p16%@test.local'").catch(() => {});
    if (fx.restId) {
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [fx.restId]).catch(() => {});
    }
    await client.query("DELETE FROM users WHERE email LIKE 'p16%@test.local'").catch(() => {});
  } finally {
    await client.end();
  }
});

test("login token works, then logout revokes it everywhere (REST + live socket severed)", async () => {
  const login = await api("POST", "/auth/login", { body: { email: fx.email, password: "password123" } });
  assert.equal(login.status, 200, login.text.slice(0, 200));
  fx.token1 = login.json.data.token;
  const claims = jwt.decode(fx.token1);
  assert.equal(claims.tv, 1, "first login embeds tokenVersion 1");

  const me = await api("GET", "/auth/me", { auth: fx.token1 });
  assert.equal(me.status, 200);

  const conn = await connectSocket(fx.token1);
  assert.ok(conn.ok, `socket should connect: ${conn.error}`);
  const disconnected = waitDisconnect(conn.socket);

  const out = await api("POST", "/auth/logout", { auth: fx.token1 });
  assert.equal(out.status, 200, out.text.slice(0, 200));
  assert.equal(await disconnected, true, "live socket must be severed on logout");

  const meAfter = await api("GET", "/auth/me", { auth: fx.token1 });
  assert.equal(meAfter.status, 401, "presented token must be revoked after logout");

  const reconnect = await connectSocket(fx.token1);
  assert.equal(reconnect.ok, false, "revoked token must not reconnect");
});

test("password reset revokes all prior tokens; fresh login works", async () => {
  const login = await api("POST", "/auth/login", { body: { email: fx.email, password: "password123" } });
  assert.equal(login.status, 200);
  fx.token2 = login.json.data.token;
  assert.equal((await api("GET", "/auth/me", { auth: fx.token2 })).status, 200);

  const code = "135790";
  await client.query(
    'INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt") VALUES ($1,$2,$3,\'RESET_PASSWORD\',0,$4,$5)',
    [
      `p16otp_${suffix}`, fx.email, sha256(code),
      new Date().toISOString().slice(0, 23),
      new Date(Date.now() + 5 * 60_000).toISOString().slice(0, 23),
    ],
  );
  const verify = await api("POST", "/auth/verify-reset-otp", { body: { email: fx.email, otp: code } });
  assert.equal(verify.status, 200, verify.text.slice(0, 300));
  const resetToken = verify.json.data.resetToken;
  assert.ok(resetToken);

  const reset = await api("POST", "/auth/reset-password", {
    body: { resetToken, password: "newpassword456" },
  });
  assert.equal(reset.status, 200, reset.text.slice(0, 200));

  const stale = await api("GET", "/auth/me", { auth: fx.token2 });
  assert.equal(stale.status, 401, "pre-reset token must be revoked");
  const staleSocket = await connectSocket(fx.token2);
  assert.equal(staleSocket.ok, false, "pre-reset token must not open a socket");

  const oldPw = await api("POST", "/auth/login", { body: { email: fx.email, password: "password123" } });
  assert.equal(oldPw.status, 401);
  const fresh = await api("POST", "/auth/login", { body: { email: fx.email, password: "newpassword456" } });
  assert.equal(fresh.status, 200);
  fx.token3 = fresh.json.data.token;
  assert.equal((await api("GET", "/auth/me", { auth: fx.token3 })).status, 200);
  assert.ok(jwt.decode(fx.token3).tv >= 3, "version advanced through logout + reset bumps");
});

test("deleted user's token is rejected (401)", async () => {
  const email2 = `p16gone_${suffix}@test.local`;
  const user2 = `p16goneuser_${suffix}`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P16 Gone',$2,'x','OWNER', now())",
    [user2, email2],
  );
  const token = jwt.sign({ id: user2, name: "Gone", email: email2, role: "OWNER", tv: 1 }, SECRET, { expiresIn: "10m" });
  await client.query("DELETE FROM users WHERE id = $1", [user2]);
  const me = await api("GET", "/auth/me", { auth: token });
  assert.equal(me.status, 401);
});

test("legacy token without tv passes only while DB version is 1 (compat bridge)", async () => {
  const email3 = `p16legacy_${suffix}@test.local`;
  const user3 = `p16legacyuser_${suffix}`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P16 Legacy',$2,'x','OWNER', now())",
    [user3, email3],
  );
  const legacy = jwt.sign({ id: user3, name: "Legacy", email: email3, role: "OWNER" }, SECRET, { expiresIn: "10m" });
  const me = await api("GET", "/auth/me", { auth: legacy });
  assert.equal(me.status, 200, "missing tv treated as v1 while DB version is 1");

  await client.query('UPDATE users SET "tokenVersion" = 2 WHERE id = $1', [user3]);
  const meAfter = await api("GET", "/auth/me", { auth: legacy });
  assert.equal(meAfter.status, 401, "legacy token rejected once version bumped past 1");
});

test("admin regression: legacy operator token (no tv) still reaches admin routes", async () => {
  const op = await client.query("SELECT id, \"tokenVersion\" FROM users WHERE LOWER(email) = LOWER($1)", [ADMIN_EMAIL]);
  assert.equal(op.rows.length, 1, "operator user must exist in test DB");
  // Minted the legacy way (no tv claim) — compat path must admit it
  // while the operator row is still at version 1.
  const legacyAdmin = jwt.sign(
    { id: op.rows[0].id, name: "Operator", email: ADMIN_EMAIL, role: "OWNER" },
    SECRET,
    { expiresIn: "10m" },
  );
  const res = await api("GET", "/admin/restaurants?limit=1", { auth: legacyAdmin });
  assert.equal(res.status, 200, res.text.slice(0, 200));
});
