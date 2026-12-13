import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createHash } from "node:crypto";
import "dotenv/config";

/**
 * TASK 1 — Signup + OTP verification tests (registration flow only).
 *
 * Runs against the isolated test backend (http://localhost:3101) and the
 * disposable `tabletap_test_audit` database. NEVER targets port 3001 or the
 * development `tabletap` database: the guard below aborts before any DB
 * connection if DATABASE_URL / TEST_API_URL point anywhere else. The runner
 * must supply both env vars (dotenv does not override already-set env vars):
 *
 *   DATABASE_URL=postgresql://USER:PASS@localhost:5432/tabletap_test_audit \
 *   TEST_API_URL=http://localhost:3101/api \
 *     node --test test/signup-otp.test.mjs
 *
 * Email handling: the test backend runs with NODE_ENV=test and real Brevo
 * credentials, so its dev-mode "log the OTP" fallback is OFF and a real
 * send-otp call attempts a real Brevo delivery. Following the existing
 * repo mechanism (see subscription-on-signup.test.mjs), all recipients are
 * reserved `@test.local` addresses (no real user can receive mail), the
 * generation endpoint is exercised exactly once, and verification cases use
 * known-code OTP hashes inserted directly into the test DB. Actual email
 * delivery to a real inbox is therefore BLOCKED (not tested) by design.
 *
 * Cleanup deletes ONLY rows created by this file (scoped by email/id).
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";

/* Test-isolation safety guard: refuse to run against anything but the
 * disposable test DB (tabletap_test_audit) via the test backend (:3101). */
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
const emails = {};       // case name -> email created by this file
const userIds = [];      // verified users created by this file
const restaurantIds = []; // restaurants created by this file

function emailFor(caseName) {
  const e = `otp-audit-${suffix}-${caseName}@test.local`;
  emails[caseName] = e;
  return e;
}

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json };
}

function signupBody(email, restaurantName) {
  return {
    name: "OTP Audit Owner",
    restaurantName,
    email,
    password: "password123",
  };
}

/** Insert a known-code REGISTRATION OTP hash directly (existing repo mechanism). */
async function insertKnownOtp(email, code, { expired = false } = {}) {
  const otpHash = createHash("sha256").update(code).digest("hex");
  const expiresAt = expired
    ? new Date(Date.now() - 60_000).toISOString()
    : new Date(Date.now() + 5 * 60_000).toISOString();
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), $4)`,
    [`otp-audit-${suffix}-${email}`, email, otpHash, expiresAt]
  );
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
});

test.after(async () => {
  try {
    for (const restaurantId of restaurantIds) {
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [restaurantId]).catch(() => {});
      await client.query("DELETE FROM restaurants WHERE id = $1", [restaurantId]).catch(() => {});
    }
    for (const userId of userIds) {
      await client.query("DELETE FROM users WHERE id = $1", [userId]).catch(() => {});
    }
    for (const email of Object.values(emails)) {
      await client.query("DELETE FROM otp_verifications WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM pending_users WHERE email = $1", [email]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

// ── Case 1: valid signup creates a pending user (bcrypt password, no user yet) ──

test("1. valid signup -> 201 and pending_users row with bcrypt hash", async () => {
  const email = emailFor("signup");

  const res = await api("POST", "/auth/signup", signupBody(email, `Audit Bistro ${suffix}`));
  assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.success, true);

  const pending = await client.query(
    'SELECT name, email, password, "restaurantName" FROM pending_users WHERE email = $1',
    [email]
  );
  assert.equal(pending.rows.length, 1, "pending_users row should exist");
  assert.equal(pending.rows[0].name, "OTP Audit Owner");
  assert.equal(pending.rows[0].restaurantName, `Audit Bistro ${suffix}`);
  assert.match(pending.rows[0].password, /^\$2[aby]\$/, "password must be a bcrypt hash");
  assert.ok(!pending.rows[0].password.includes("password123"), "plaintext password must never be stored");

  const users = await client.query("SELECT id FROM users WHERE email = $1", [email]);
  assert.equal(users.rows.length, 0, "no verified user should exist before OTP verification");
});

// ── Case 2: OTP generation persists a hashed, expiring REGISTRATION OTP ──
// (Email *delivery* is BLOCKED: NODE_ENV=test disables the dev log-fallback
// and Brevo credentials are real; recipient is a reserved @test.local
// address so no real user can receive mail. HTTP status is logged, and the
// persisted row — created before the send attempt — is what is asserted.)

test("2. OTP generation persists hashed REGISTRATION OTP with ~5 min expiry", async () => {
  const email = emailFor("generate");

  const signup = await api("POST", "/auth/signup", signupBody(email, `Gen Kitchen ${suffix}`));
  assert.equal(signup.status, 201, `signup should succeed, got ${signup.status}`);

  const send = await api("POST", "/auth/send-otp", { email });
  console.log(`[INFO] POST /auth/send-otp (@test.local) HTTP ${send.status} — delivery via real Brevo is out of scope (BLOCKED); asserting persisted generation only.`);

  const otp = await client.query(
    'SELECT "otpHash", type, attempts, "createdAt", "expiresAt" FROM otp_verifications WHERE email = $1 AND type = \'REGISTRATION\' ORDER BY "createdAt" DESC LIMIT 1',
    [email]
  );
  assert.equal(otp.rows.length, 1, "a REGISTRATION OTP row should be persisted");
  const row = otp.rows[0];
  assert.equal(row.type, "REGISTRATION");
  assert.match(row.otpHash, /^[0-9a-f]{64}$/, "OTP must be stored as a SHA-256 hex digest, never plaintext");
  assert.equal(row.attempts, 0);
  const ttlMin = (new Date(row.expiresAt).getTime() - new Date(row.createdAt).getTime()) / 60_000;
  assert.ok(ttlMin >= 4 && ttlMin <= 6, `OTP TTL should be ~5 minutes, got ${ttlMin.toFixed(2)} min`);
});

// ── Case 3: correct OTP verification promotes pending user + restaurant ──

test("3. correct OTP -> 200, user + restaurant + FREE_TRIAL subscription created, staging rows deleted", async () => {
  const email = emailFor("correct");
  const code = "246810";

  const signup = await api("POST", "/auth/signup", signupBody(email, `Verify Diner ${suffix}`));
  assert.equal(signup.status, 201, `signup should succeed, got ${signup.status}`);

  await insertKnownOtp(email, code);

  const res = await api("POST", "/auth/verify-otp", { email, otp: code });
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.message, "OTP verified successfully");

  const user = await client.query('SELECT id, name, email, role FROM users WHERE email = $1', [email]);
  assert.equal(user.rows.length, 1, "verified user row should exist");
  assert.equal(user.rows[0].role, "OWNER");
  const userId = user.rows[0].id;
  userIds.push(userId);

  const restaurant = await client.query(
    'SELECT id, name, slug, "ownerId" FROM restaurants WHERE "ownerId" = $1',
    [userId]
  );
  assert.equal(restaurant.rows.length, 1, "restaurant row should exist");
  assert.equal(restaurant.rows[0].name, `Verify Diner ${suffix}`);
  assert.equal(restaurant.rows[0].ownerId, userId);
  restaurantIds.push(restaurant.rows[0].id);

  const sub = await client.query(
    `SELECT s.status, p.key FROM subscriptions s JOIN plans p ON p.id = s."planId"
     WHERE s."restaurantId" = $1`,
    [restaurant.rows[0].id]
  );
  assert.equal(sub.rows.length, 1, "exactly one subscription should be created");
  assert.equal(sub.rows[0].key, "FREE_TRIAL");
  assert.equal(sub.rows[0].status, "TRIALING");

  const pending = await client.query("SELECT id FROM pending_users WHERE email = $1", [email]);
  assert.equal(pending.rows.length, 0, "pending row should be deleted after promotion");
  const otp = await client.query("SELECT id FROM otp_verifications WHERE email = $1", [email]);
  assert.equal(otp.rows.length, 0, "OTP row should be deleted after successful verification");
});

// ── Case 4: incorrect OTP is rejected and the attempt is counted ──

test("4. incorrect OTP -> 400 Invalid OTP, no user created, attempts incremented", async () => {
  const email = emailFor("wrong");
  const storedCode = "135791";

  const signup = await api("POST", "/auth/signup", signupBody(email, `Wrongway Cafe ${suffix}`));
  assert.equal(signup.status, 201, `signup should succeed, got ${signup.status}`);

  await insertKnownOtp(email, storedCode);

  const res = await api("POST", "/auth/verify-otp", { email, otp: "000000" });
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.message, "Invalid OTP");

  const users = await client.query("SELECT id FROM users WHERE email = $1", [email]);
  assert.equal(users.rows.length, 0, "incorrect OTP must not create a user");

  const pending = await client.query("SELECT id FROM pending_users WHERE email = $1", [email]);
  assert.equal(pending.rows.length, 1, "pending row should remain after a failed attempt");

  const otp = await client.query('SELECT attempts FROM otp_verifications WHERE email = $1', [email]);
  assert.equal(otp.rows.length, 1);
  assert.equal(otp.rows[0].attempts, 1, "failed attempt should be counted");
});

// ── Case 5: expired OTP is rejected (supported: 5-minute expiry) ──

test("5. expired OTP -> 400 OTP Expired, no user created", async () => {
  const email = emailFor("expired");
  const code = "112233";

  const signup = await api("POST", "/auth/signup", signupBody(email, `Late Table ${suffix}`));
  assert.equal(signup.status, 201, `signup should succeed, got ${signup.status}`);

  await insertKnownOtp(email, code, { expired: true });

  const res = await api("POST", "/auth/verify-otp", { email, otp: code });
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.message, "OTP Expired");

  const users = await client.query("SELECT id FROM users WHERE email = $1", [email]);
  assert.equal(users.rows.length, 0, "expired OTP must not create a user");
});

// ── Case 6: duplicate email signup (already-verified user) is rejected ──

test("6. duplicate signup for verified email -> 409 Email already registered", async () => {
  const email = emails.correct; // verified in case 3
  assert.ok(email, "case 3 must run first");

  const res = await api("POST", "/auth/signup", signupBody(email, `Duplicate Diner ${suffix}`));
  assert.equal(res.status, 409, `expected 409, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.message, "Email already registered");

  const users = await client.query("SELECT id FROM users WHERE email = $1", [email]);
  assert.equal(users.rows.length, 1, "still exactly one user row for the email");
});
