import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createHash, randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 10 — Brevo HTTP API auth-email flows (live backend :3101, test DB).
 *
 * The backend under test must be launched with a FAKE Brevo key
 * (BREVO_API_KEY=fake-test-key-not-real) and NODE_ENV=development, so the
 * provider rejects with 401 and the dev fallback absorbs it — no real
 * email is ever sent. Delivery correctness (request shape, multipart
 * templates, error propagation) is proven by test/email-unit.test.mjs
 * with a stubbed fetch; this suite proves the live API flows around it:
 * generic responses with no code leakage, hashed OTP storage, cooldown,
 * expiry, attempt limits, and the full reset lifecycle incl. single-use.
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101).
 * Fixtures are synthetic p10b-prefixed emails, removed in test.after.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";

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
const PASSWORD = "Phase10Pass123!";
const NEW_PASSWORD = "Phase10NewPass456!";
const emails = {
  a: `p10ba_${suffix}@test.local`,
  b: `p10bb_${suffix}@test.local`,
  c: `p10bc_${suffix}@test.local`,
};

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

const sha256 = (v) => createHash("sha256").update(v).digest("hex");

async function seedOtp(email, code, type, expiresAtMinutesFromNow) {
  await client.query("DELETE FROM otp_verifications WHERE email = $1 AND type = $2", [email, type]);
  // Expiry computed in SQL UTC: timestamps are TIMESTAMP(3) without tz and
  // a JS Date parameter would be shifted by the session timezone (+5:30),
  // which would resurrect "expired" rows into the future.
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1,$2,$3,$4,0,(now() AT TIME ZONE 'UTC'),(now() AT TIME ZONE 'UTC') + ($5 || ' minutes')::interval)`,
    [`p10botp_${randomBytes(6).toString("hex")}`, email, sha256(code), type, String(expiresAtMinutesFromNow)],
  );
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
});

test.after(async () => {
  try {
    for (const email of Object.values(emails)) {
      const u = await client.query("SELECT id FROM users WHERE email = $1", [email]);
      if (u.rows.length) {
        const rests = await client.query('SELECT id FROM restaurants WHERE "ownerId" = $1', [u.rows[0].id]);
        for (const r of rests.rows) {
          await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [r.id]).catch(() => {});
          await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [r.id]).catch(() => {});
          await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [r.id]).catch(() => {});
          await client.query("DELETE FROM restaurants WHERE id = $1", [r.id]).catch(() => {});
        }
        await client.query("DELETE FROM users WHERE id = $1", [u.rows[0].id]).catch(() => {});
      }
      await client.query("DELETE FROM used_reset_tokens WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM otp_verifications WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM pending_users WHERE email = $1", [email]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

test("1. send-otp with failing provider: generic 200, no code leaked, only hash stored", async () => {
  const email = emails.a;
  const su = await api("POST", "/auth/signup", {
    body: { name: "P10B Owner", restaurantName: `P10B Diner ${suffix}`, email, password: PASSWORD },
  });
  assert.equal(su.status, 201, `signup: ${su.status} ${su.text.slice(0, 200)}`);

  const sent = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(sent.status, 200, `send-otp (dev fallback): ${sent.status} ${sent.text.slice(0, 200)}`);
  assert.ok(!/\b\d{6}\b/.test(sent.text), "send-otp response must never contain a code");

  const rows = await client.query(
    "SELECT \"otpHash\" FROM otp_verifications WHERE email = $1 AND type = 'REGISTRATION'",
    [email],
  );
  assert.equal(rows.rows.length, 1, "exactly one live OTP row");
  assert.match(rows.rows[0].otpHash, /^[0-9a-f]{64}$/, "stored value is a SHA-256 hash, not the code");
});

test("2. seeded code verifies end-to-end (signup promotion + login); wrong code rejected", async () => {
  const email = emails.a;
  await seedOtp(email, "112233", "REGISTRATION", 5);

  const wrong = await api("POST", "/auth/verify-otp", { body: { email, otp: "999888" } });
  assert.equal(wrong.status, 400, `wrong code: ${wrong.status}`);

  const ok = await api("POST", "/auth/verify-otp", { body: { email, otp: "112233" } });
  assert.equal(ok.status, 200, `correct code: ${ok.status} ${ok.text.slice(0, 200)}`);

  const login = await api("POST", "/auth/login", { body: { email, password: PASSWORD } });
  assert.equal(login.status, 200, "promoted user can log in");

  const replay = await api("POST", "/auth/verify-otp", { body: { email, otp: "112233" } });
  assert.ok(replay.status >= 400, `consumed code must not verify twice: ${replay.status}`);
});

test("3. resend cooldown returns 429 immediately after a send", async () => {
  const email = emails.b;
  const su = await api("POST", "/auth/signup", {
    body: { name: "P10B Two", restaurantName: `P10B Two ${suffix}`, email, password: PASSWORD },
  });
  assert.equal(su.status, 201);
  const first = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(first.status, 200);
  const second = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(second.status, 429, `cooldown: expected 429, got ${second.status}`);
  assert.match(second.json.message, /wait \d+s/i);
});

test("4. expired OTP is rejected with the expiry message", async () => {
  const email = emails.c;
  const su = await api("POST", "/auth/signup", {
    body: { name: "P10B Three", restaurantName: `P10B Three ${suffix}`, email, password: PASSWORD },
  });
  assert.equal(su.status, 201);
  await seedOtp(email, "445566", "REGISTRATION", -1);
  const res = await api("POST", "/auth/verify-otp", { body: { email, otp: "445566" } });
  assert.equal(res.status, 400, `expired: expected 400, got ${res.status}`);
  assert.match(res.json.message, /expired/i);
});

test("5. attempt limit discards the code after five wrong tries (429)", async () => {
  const email = emails.c;
  await seedOtp(email, "777888", "REGISTRATION", 5);
  let last;
  for (let i = 0; i < 5; i++) {
    last = await api("POST", "/auth/verify-otp", { body: { email, otp: "000111" } });
  }
  assert.equal(last.status, 429, `fifth wrong attempt: expected 429, got ${last.status}`);
  const ok = await api("POST", "/auth/verify-otp", { body: { email, otp: "777888" } });
  assert.ok(ok.status >= 400, "discarded code can no longer verify");
});

test("6. forgot-password is generic; seeded reset code completes single-use reset", async () => {
  const email = emails.a; // verified in test 2
  // Age any prior reset OTP beyond cooldown, then request (provider fails
  // with the fake key; dev fallback keeps the generic 200 contract).
  await client.query(
    "UPDATE otp_verifications SET \"createdAt\" = (now() AT TIME ZONE 'UTC') - interval '40 seconds' WHERE email = $1 AND type = 'RESET_PASSWORD'",
    [email],
  );
  const forgot = await api("POST", "/auth/forgot-password", { body: { email } });
  assert.equal(forgot.status, 200, `forgot: ${forgot.status}`);
  assert.ok(!/\b\d{6}\b/.test(forgot.text), "forgot response must never contain a code");

  await seedOtp(email, "334455", "RESET_PASSWORD", 5);
  const wrong = await api("POST", "/auth/verify-reset-otp", { body: { email, otp: "999888" } });
  assert.equal(wrong.status, 400, `wrong reset code: ${wrong.status}`);

  const verified = await api("POST", "/auth/verify-reset-otp", { body: { email, otp: "334455" } });
  assert.equal(verified.status, 200, `verify reset: ${verified.status} ${verified.text.slice(0, 200)}`);
  const resetToken = verified.json.data.resetToken;
  assert.ok(resetToken, "reset token issued");

  const reset = await api("POST", "/auth/reset-password", {
    body: { resetToken, password: NEW_PASSWORD },
  });
  assert.equal(reset.status, 200, `reset: ${reset.status}`);

  const replay = await api("POST", "/auth/reset-password", {
    body: { resetToken, password: "AnotherPass123!" },
  });
  assert.equal(replay.status, 401, `replayed reset token: expected 401, got ${replay.status}`);

  const consumed = await client.query(
    "SELECT count(*)::int n FROM used_reset_tokens WHERE email = $1",
    [email],
  );
  assert.equal(consumed.rows[0].n, 1, "consumed token recorded exactly once");

  const oldLogin = await api("POST", "/auth/login", { body: { email, password: PASSWORD } });
  assert.equal(oldLogin.status, 401, "old password must no longer work");
  const newLogin = await api("POST", "/auth/login", { body: { email, password: NEW_PASSWORD } });
  assert.equal(newLogin.status, 200, "new password must work");
});
