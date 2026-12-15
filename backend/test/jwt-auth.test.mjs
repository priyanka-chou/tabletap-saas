import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";
import "dotenv/config";

/**
 * TASK 3 — JWT authentication + GET /api/auth/me tests (only).
 *
 * Runs against the isolated test backend (http://localhost:3101) and the
 * disposable `tabletap_test_audit` database. The guard below aborts before
 * any DB connection unless DATABASE_URL is tabletap_test_audit and
 * TEST_API_URL targets port 3101 (dotenv does not override env already set):
 *
 *   DATABASE_URL=postgresql://USER:PASS@localhost:5432/tabletap_test_audit \
 *   TEST_API_URL=http://localhost:3101/api \
 *     node --test test/jwt-auth.test.mjs
 *
 * Fixture: one clearly isolated synthetic account is created in test.before
 * via signup + known-code OTP verify (existing repo mechanism — no email
 * sent), then logged in to obtain a genuine token. Additional test tokens
 * are minted locally with jsonwebtoken (correct secret / wrong secret /
 * expired / malformed claims). No real user credentials are used and no
 * token values are printed. Cleanup deletes ONLY this file's own rows.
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
const WRONG_SECRET = "wrong-secret-for-jwt-test-only";
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

const suffix = Date.now().toString(36);
const EMAIL = `jwt-audit-${suffix}@test.local`;
const PASSWORD = "JwtAudit123!";
const NAME = "JWT Audit Owner";
const RESTAURANT = `JWT Audit Kitchen ${suffix}`;
const OTP_CODE = "975310";

let userId = null;
let restaurantId = null;
let validToken = null; // genuine login-issued token (never printed)

async function api(method, path, { body, token, cookie } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  if (cookie !== undefined) headers.Cookie = `token=${cookie}`;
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

function mint(claims, { secret = SECRET, expiresIn = "5m" } = {}) {
  return jwt.sign(claims, secret, { expiresIn });
}

function realClaims(overrides = {}) {
  return { id: userId, name: NAME, email: EMAIL, role: "OWNER", ...overrides };
}

function hasKeyDeep(value, key) {
  if (Array.isArray(value)) return value.some((v) => hasKeyDeep(v, key));
  if (value && typeof value === "object") {
    return Object.entries(value).some(([k, v]) => k === key || hasKeyDeep(v, key));
  }
  return false;
}

test.before(async () => {
  assert.ok(SECRET, "JWT_SECRET must be set (backend/.env) to mint test tokens");
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");

  // Fixture account: signup -> known OTP -> verify (no email sent), then login.
  const signup = await api("POST", "/auth/signup", {
    body: { name: NAME, restaurantName: RESTAURANT, email: EMAIL, password: PASSWORD },
  });
  assert.equal(signup.status, 201, `fixture signup failed: ${signup.status}`);

  const otpHash = createHash("sha256").update(OTP_CODE).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), now() + interval '5 minutes')`,
    [`jwt-audit-otp-${suffix}`, EMAIL, otpHash]
  );

  const verifyRes = await api("POST", "/auth/verify-otp", { body: { email: EMAIL, otp: OTP_CODE } });
  assert.equal(verifyRes.status, 200, `fixture OTP verify failed: ${verifyRes.status}`);

  const user = await client.query("SELECT id FROM users WHERE email = $1", [EMAIL]);
  assert.equal(user.rows.length, 1, "fixture user should exist");
  userId = user.rows[0].id;
  const rest = await client.query('SELECT id FROM restaurants WHERE "ownerId" = $1', [userId]);
  assert.equal(rest.rows.length, 1, "fixture restaurant should exist");
  restaurantId = rest.rows[0].id;

  const login = await api("POST", "/auth/login", { body: { email: EMAIL, password: PASSWORD } });
  assert.equal(login.status, 200, `fixture login failed: ${login.status}`);
  validToken = login.json.data.token;
  assert.ok(validToken, "fixture login should issue a token");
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

// ── Case 1: valid JWT -> /api/auth/me returns the correct user ──

test("1. GET /api/auth/me with valid Bearer JWT returns the correct user", async () => {
  const res = await api("GET", "/auth/me", { token: validToken });
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.json?.message}`);

  const data = res.json.data;
  assert.equal(data.id, userId);
  assert.equal(data.email, EMAIL);
  assert.equal(data.name, NAME);
  assert.equal(data.role, "OWNER");
  assert.equal(data.restaurantName, RESTAURANT);
  assert.equal(data.isVerified, true);
  assert.equal(data.restaurant?.id, restaurantId);
});

// ── Case 2: no token -> rejected ──

test("2. GET /api/auth/me without a token -> 401 Authentication required", async () => {
  const none = await api("GET", "/auth/me");
  assert.equal(none.status, 401, `expected 401, got ${none.status}`);
  assert.equal(none.json.message, "Authentication required");

  const empty = await api("GET", "/auth/me", { token: "" });
  assert.equal(empty.status, 401, `empty bearer: expected 401, got ${empty.status}`);
  assert.equal(empty.json.message, "Authentication required");
});

// ── Case 3: invalid JWT (tampered signature; validly-signed unknown user) ──

test("3. invalid JWTs -> 401 (tampered signature; correctly-signed unknown user)", async () => {
  const tampered = validToken.slice(0, -4) + "AAAA";
  assert.notEqual(tampered, validToken);
  const tamperedRes = await api("GET", "/auth/me", { token: tampered });
  assert.equal(tamperedRes.status, 401, `tampered: expected 401, got ${tamperedRes.status}`);
  assert.equal(tamperedRes.json.message, "Invalid authentication token");

  const ghost = mint({
    id: `nonexistent-${suffix}`,
    name: "Ghost User",
    email: `jwt-audit-${suffix}-ghost@test.local`,
    role: "OWNER",
  });
  const ghostRes = await api("GET", "/auth/me", { token: ghost });
  assert.equal(ghostRes.status, 401, `unknown user: expected 401, got ${ghostRes.status}: ${ghostRes.json?.message}`);
  // Phase 16: `authenticate` rejects unknown/deleted users itself with the
  // generic message (previously the /auth/me handler's "User not found"
  // leaked through). Same 401 status; generic wording is intentional.
  assert.equal(ghostRes.json.message, "Invalid authentication token");
});

// ── Case 4: malformed JWTs ──

test("4. malformed JWTs -> 401 (garbage strings; payload missing email claim)", async () => {
  for (const bad of ["garbage", "aaa.bbb.ccc"]) {
    const res = await api("GET", "/auth/me", { token: bad });
    assert.equal(res.status, 401, `"${bad}": expected 401, got ${res.status}`);
    assert.equal(res.json.message, "Invalid authentication token");
  }

  const noEmail = mint({ id: userId, name: NAME, role: "OWNER" }); // correctly signed, bad payload
  const res = await api("GET", "/auth/me", { token: noEmail });
  assert.equal(res.status, 401, `missing-email-claim: expected 401, got ${res.status}`);
  assert.equal(res.json.message, "Malformed token payload");
});

// ── Case 5: expired JWT ──

test("5. expired JWT -> 401 Token has expired", async () => {
  const expired = mint(realClaims(), { expiresIn: "-10s" });
  const res = await api("GET", "/auth/me", { token: expired });
  assert.equal(res.status, 401, `expected 401, got ${res.status}: ${res.json?.message}`);
  assert.equal(res.json.message, "Token has expired");
});

// ── Case 6: JWT signed with an incorrect secret ──

test("6. JWT signed with wrong secret -> 401 Invalid authentication token", async () => {
  const forged = mint(realClaims(), { secret: WRONG_SECRET });
  const res = await api("GET", "/auth/me", { token: forged });
  assert.equal(res.status, 401, `expected 401, got ${res.status}: ${res.json?.message}`);
  assert.equal(res.json.message, "Invalid authentication token");
});

// ── Case 7: protected API access with a valid token (Bearer + cookie) ──

test("7. protected routes accept the valid token (other route via Bearer; /me via cookie)", async () => {
  const rest = await api("GET", "/restaurants/me", { token: validToken });
  assert.equal(rest.status, 200, `GET /restaurants/me: expected 200, got ${rest.status}: ${rest.json?.message}`);
  assert.equal(rest.json.data?.name, RESTAURANT);
  assert.equal(rest.json.data?.id, restaurantId);

  const viaCookie = await api("GET", "/auth/me", { cookie: validToken });
  assert.equal(viaCookie.status, 200, `cookie token: expected 200, got ${viaCookie.status}: ${viaCookie.json?.message}`);
  assert.equal(viaCookie.json.data?.email, EMAIL);
});

// ── Case 8: /me response exposes no password hashes or token ──

test("8. /api/auth/me response contains no password field, bcrypt hash, or token echo", async () => {
  const res = await api("GET", "/auth/me", { token: validToken });
  assert.equal(res.status, 200);

  assert.equal(hasKeyDeep(res.json, "password"), false, "no 'password' key anywhere in the response");
  assert.ok(!res.text.includes('"password"'), "raw body must not contain a password field");
  assert.ok(!/\$2[aby]\$/.test(res.text), "raw body must not contain a bcrypt hash");
  assert.ok(!res.text.includes(validToken), "raw body must not echo the JWT itself");
  assert.ok(!("password" in res.json.data), "top-level user payload must not include password");
});
