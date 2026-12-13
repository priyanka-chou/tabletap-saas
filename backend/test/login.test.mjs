import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";
import "dotenv/config";

/**
 * TASK 2 — Login tests (login flow only; no logout / password-reset).
 *
 * Runs against the isolated test backend (http://localhost:3101) and the
 * disposable `tabletap_test_audit` database. The guard below aborts before
 * any DB connection unless DATABASE_URL is tabletap_test_audit and
 * TEST_API_URL targets port 3101 (dotenv does not override env already set):
 *
 *   DATABASE_URL=postgresql://USER:PASS@localhost:5432/tabletap_test_audit \
 *   TEST_API_URL=http://localhost:3101/api \
 *     node --test test/login.test.mjs
 *
 * Fixture: one clearly isolated synthetic account is created in test.before
 * via the signup + OTP path (known-code OTP hash inserted directly, the
 * existing repo mechanism — no email is sent) and removed in test.after.
 * Cleanup deletes ONLY rows created by this file.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";

/* Test-isolation safety guard (same pattern as the other backend tests). */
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
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

const suffix = Date.now().toString(36);
const EMAIL = `login-audit-${suffix}@test.local`;
const PASSWORD = "LoginAudit123!";
const NAME = "Login Audit Owner";
const RESTAURANT = `Login Audit Kitchen ${suffix}`;
const OTP_CODE = "864209";

let userId = null;
let restaurantId = null;

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json, headers: res.headers };
}

async function counts() {
  const users = await client.query("SELECT count(*)::int AS n FROM users WHERE email = $1", [EMAIL]);
  const rests = await client.query('SELECT count(*)::int AS n FROM restaurants WHERE "ownerId" = $1', [userId]);
  const pending = await client.query("SELECT count(*)::int AS n FROM pending_users WHERE email = $1", [EMAIL]);
  const subs = await client.query('SELECT count(*)::int AS n FROM subscriptions WHERE "restaurantId" = $1', [restaurantId]);
  return { users: users.rows[0].n, restaurants: rests.rows[0].n, pending: pending.rows[0].n, subscriptions: subs.rows[0].n };
}

test.before(async () => {
  assert.ok(SECRET, "JWT_SECRET must be set (backend/.env) to verify tokens");
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");

  // Fixture account: signup -> known OTP -> verify (no email sent).
  const signup = await api("POST", "/auth/signup", {
    name: NAME, restaurantName: RESTAURANT, email: EMAIL, password: PASSWORD,
  });
  assert.equal(signup.status, 201, `fixture signup failed: ${signup.status} ${JSON.stringify(signup.json)}`);

  const otpHash = createHash("sha256").update(OTP_CODE).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), now() + interval '5 minutes')`,
    [`login-audit-otp-${suffix}`, EMAIL, otpHash]
  );

  const verify = await api("POST", "/auth/verify-otp", { email: EMAIL, otp: OTP_CODE });
  assert.equal(verify.status, 200, `fixture OTP verify failed: ${verify.status} ${JSON.stringify(verify.json)}`);

  const user = await client.query("SELECT id FROM users WHERE email = $1", [EMAIL]);
  assert.equal(user.rows.length, 1, "fixture user should exist");
  userId = user.rows[0].id;
  const rest = await client.query('SELECT id FROM restaurants WHERE "ownerId" = $1', [userId]);
  assert.equal(rest.rows.length, 1, "fixture restaurant should exist");
  restaurantId = rest.rows[0].id;
});

test.after(async () => {
  try {
    if (restaurantId) {
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [restaurantId]).catch(() => {});
      await client.query("DELETE FROM restaurants WHERE id = $1", [restaurantId]).catch(() => {});
    }
    if (userId) {
      await client.query("DELETE FROM users WHERE id = $1", [userId]).catch(() => {});
    }
    await client.query("DELETE FROM otp_verifications WHERE email = $1", [EMAIL]).catch(() => {});
    await client.query("DELETE FROM pending_users WHERE email = $1", [EMAIL]).catch(() => {});
  } finally {
    await client.end();
  }
});

// ── Case 1 + 6 (shape part): valid login returns token, user info, cookie ──

test("1/6. valid verified-owner login -> 200 with token, safe user object, HttpOnly cookie", async () => {
  const res = await api("POST", "/auth/login", { email: EMAIL, password: PASSWORD });

  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.success, true);
  assert.equal(res.json.message, "Login successful");

  const { token, user } = res.json.data ?? {};
  assert.equal(typeof token, "string", "data.token should be a string");
  assert.equal(token.split(".").length, 3, "token should be a JWT (3 segments)");

  assert.ok(user, "data.user should exist");
  assert.equal(user.id, userId);
  assert.equal(user.email, EMAIL);
  assert.equal(user.name, NAME);
  assert.equal(user.role, "OWNER");
  assert.ok(!("password" in user), "user object must not expose the password hash");

  const setCookie = res.headers.getSetCookie?.().join("; ") ?? res.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /token=/, "login should set the token cookie");
  assert.match(setCookie, /HttpOnly/i, "token cookie should be HttpOnly");
});

// ── Case 2: incorrect password ──

test("2. incorrect password -> 401 generic message", async () => {
  const res = await api("POST", "/auth/login", { email: EMAIL, password: "WrongPassword999" });
  assert.equal(res.status, 401, `expected 401, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.success, false);
  assert.equal(res.json.message, "Invalid email or password");
  assert.ok(!res.json.data?.token, "no token should be issued");
});

// ── Case 3: unregistered email (same generic message — no enumeration) ──

test("3. unregistered email -> 401 with the same generic message", async () => {
  const res = await api("POST", "/auth/login", {
    email: `login-audit-${suffix}-nobody@test.local`,
    password: "Whatever123!",
  });
  assert.equal(res.status, 401, `expected 401, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.message, "Invalid email or password");
});

// ── Case 4: missing email and/or password ──

test("4. missing email/password -> 400 validation errors", async () => {
  const both = await api("POST", "/auth/login", {});
  assert.equal(both.status, 400, `empty body: expected 400, got ${both.status}`);
  assert.equal(both.json.message, "email is required and must be a valid email address");

  const noPw = await api("POST", "/auth/login", { email: EMAIL });
  assert.equal(noPw.status, 400, `missing password: expected 400, got ${noPw.status}`);
  assert.equal(noPw.json.message, "password is required and must be a non-empty string");

  const noEmail = await api("POST", "/auth/login", { password: "whatever123" });
  assert.equal(noEmail.status, 400, `missing email: expected 400, got ${noEmail.status}`);
  assert.equal(noEmail.json.message, "email is required and must be a valid email address");
});

// ── Case 5: invalid email format ──

test("5. invalid email format -> 400 validation error", async () => {
  for (const bad of ["not-an-email", "missing-tld@localhost"]) {
    const res = await api("POST", "/auth/login", { email: bad, password: "whatever123" });
    assert.equal(res.status, 400, `"${bad}": expected 400, got ${res.status}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.message, "email is required and must be a valid email address");
  }
});

// ── Case 6 (crypto part): token verifies locally with expected claims ──

test("6. issued token signature verifies and carries id/email/name/role, ~1 day expiry", async () => {
  const res = await api("POST", "/auth/login", { email: EMAIL, password: PASSWORD });
  assert.equal(res.status, 200, `expected 200, got ${res.status}`);

  const token = res.json.data.token;
  const decoded = jwt.verify(token, SECRET); // throws if signature/expiry invalid
  assert.equal(decoded.id, userId);
  assert.equal(decoded.email, EMAIL);
  assert.equal(decoded.name, NAME);
  assert.equal(decoded.role, "OWNER");
  assert.equal(decoded.exp - decoded.iat, 86400, "token lifetime should be 1 day");
});

// ── Case 7: logins (successful + failed) create no duplicate records ──

test("7. repeated logins create no duplicate users/restaurants/subscriptions", async () => {
  // One more successful and one more failed attempt, then recount.
  const ok = await api("POST", "/auth/login", { email: EMAIL, password: PASSWORD });
  assert.equal(ok.status, 200);
  const bad = await api("POST", "/auth/login", { email: EMAIL, password: "nope-nope-nope" });
  assert.equal(bad.status, 401);

  const c = await counts();
  assert.deepEqual(c, { users: 1, restaurants: 1, pending: 0, subscriptions: 1 });
});
