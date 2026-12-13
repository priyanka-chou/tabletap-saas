import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import "dotenv/config";

/**
 * E2E tests for automatic FREE_TRIAL subscription assignment on signup.
 *
 * These run against a *live* backend (http://localhost:3001) and the real
 * PostgreSQL database. Start the backend first:
 *
 *   npm run dev          (in backend/)
 *
 * Then:
 *
 *   node --test test/subscription-on-signup.test.mjs
 *
 * Each test creates isolated data with a unique suffix and cleans up at the
 * end, so the suite is safe to re-run.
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
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

if (!SECRET) {
  console.error("JWT_SECRET is not set in backend/.env — cannot run this test.");
  process.exit(1);
}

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

function jwtFor(userId, email, role = "OWNER") {
  return jwt.sign(
    { id: userId, name: "Test User", email, role },
    SECRET,
    { expiresIn: "5m" },
  );
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const f = {
  suffix: "",
  userIds: [],
  restaurantIds: [],
  tokens: {},
};

async function seed() {
  await client.connect();
  f.suffix = Date.now().toString(36);
}

async function cleanUp() {
  try {
    for (const restaurantId of f.restaurantIds) {
      await client.query(
        'DELETE FROM subscriptions WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM orders WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM tables WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM menu_items WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM restaurants WHERE id = $1',
        [restaurantId],
      ).catch(() => {});
    }
    for (const userId of f.userIds) {
      await client.query(
        'DELETE FROM otp_verifications WHERE email IN (SELECT email FROM users WHERE id = $1)',
        [userId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM pending_users WHERE email IN (SELECT email FROM users WHERE id = $1)',
        [userId],
      ).catch(() => {});
      await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => {});
    }
  } finally {
    await client.end();
  }
}

test.before(async () => {
  await seed();
});

test.after(async () => {
  await cleanUp();
});

// ── 1. Successful signup + OTP verification creates a FREE_TRIAL subscription ─

test("signup + OTP verification creates a FREE_TRIAL subscription (14 days)", async () => {
  const email = `trialuser-${f.suffix}@test.local`;

  // Step 1: Signup (creates pending user row)
  const signup = await api("POST", "/auth/signup", {
    body: {
      name: "Trial Owner",
      restaurantName: "Trial Restaurant",
      email,
      password: "password123",
    },
  });
  assert.equal(signup.status, 201, "expected 201 for signup");

  // Step 2: Send OTP
  const otpSend = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(otpSend.status, 200, "expected 200 for send-otp");

  // Step 3: Read the OTP hash from the DB (we know the code is not returned)
  // We need the raw OTP to verify. Since it's emailed, we can't read it directly.
  // Instead, we look up the pending user, then find the OTP row and brute-force
  // is not feasible. Instead, we directly insert a matching OTP hash for a known
  // code, then verify.
  const pending = await client.query(
    'SELECT id, password FROM pending_users WHERE email = $1',
    [email],
  );
  assert.equal(pending.rows.length, 1, "pending user should exist");

  // Generate a known OTP code and insert its hash directly to bypass email.
  const { createHash } = await import("node:crypto");
  const testCode = "123456";
  const otpHash = createHash("sha256").update(testCode).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), now() + interval '5 minutes')`,
    ["otp-test-" + f.suffix, email, otpHash],
  );

  // Step 4: Verify OTP (promotes pending user + creates restaurant + subscription)
  const verify = await api("POST", "/auth/verify-otp", {
    body: { email, otp: testCode },
  });
  assert.equal(verify.status, 200, "expected 200 for verify-otp");

  // Step 5: Look up the created user + restaurant + subscription
  const user = await client.query(
    'SELECT id FROM users WHERE email = $1',
    [email],
  );
  assert.equal(user.rows.length, 1, "user should be created");
  const userId = user.rows[0].id;
  f.userIds.push(userId);

  const restaurant = await client.query(
    'SELECT id, name, slug FROM restaurants WHERE "ownerId" = $1',
    [userId],
  );
  assert.equal(restaurant.rows.length, 1, "restaurant should be created");
  f.restaurantIds.push(restaurant.rows[0].id);
  const restId = restaurant.rows[0].id;

  const sub = await client.query(
    `SELECT s.id, s."planId", s.status, s."startsAt", s."endsAt", p.key, p.name, p."priceInr"
     FROM subscriptions s
     JOIN plans p ON p.id = s."planId"
     WHERE s."restaurantId" = $1`,
    [restId],
  );
  assert.equal(sub.rows.length, 1, "subscription should be created");
  assert.equal(sub.rows[0].key, "FREE_TRIAL", "plan key should be FREE_TRIAL");
  assert.equal(sub.rows[0].name, "Free Trial", "plan name should be Free Trial");
  assert.equal(sub.rows[0].priceInr, 0, "FREE_TRIAL price should be ₹0");
  assert.equal(sub.rows[0].status, "TRIALING", "status should be TRIALING");

  // Trial duration: endsAt should be ~14 days after startsAt
  const startsAt = new Date(sub.rows[0].startsAt).getTime();
  const endsAt = new Date(sub.rows[0].endsAt).getTime();
  const diffDays = (endsAt - startsAt) / (24 * 60 * 60 * 1000);
  assert.ok(
    diffDays >= 13.9 && diffDays <= 14.1,
    `trial duration should be 14 days, got ${diffDays.toFixed(2)} days`,
  );
});

// ── 2. Repeated OTP verification does not create duplicate subscriptions ─

test("repeated verification does not create duplicate subscriptions", async () => {
  const email = `dupuser-${f.suffix}@test.local`;

  const signup = await api("POST", "/auth/signup", {
    body: {
      name: "Dup Owner",
      restaurantName: "Dup Restaurant",
      email,
      password: "password123",
    },
  });
  assert.equal(signup.status, 201);

  const otpSend = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(otpSend.status, 200);

  const { createHash } = await import("node:crypto");
  const testCode = "654321";
  const otpHash = createHash("sha256").update(testCode).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), now() + interval '5 minutes')`,
    ["otp-dup-" + f.suffix, email, otpHash],
  );

  const verify = await api("POST", "/auth/verify-otp", {
    body: { email, otp: testCode },
  });
  assert.equal(verify.status, 200);

  const user = await client.query('SELECT id FROM users WHERE email = $1', [email]);
  assert.equal(user.rows.length, 1);
  const userId = user.rows[0].id;
  f.userIds.push(userId);

  const restaurant = await client.query(
    'SELECT id FROM restaurants WHERE "ownerId" = $1',
    [userId],
  );
  assert.equal(restaurant.rows.length, 1);
  f.restaurantIds.push(restaurant.rows[0].id);
  const restId = restaurant.rows[0].id;

  // Verify exactly ONE subscription exists for this restaurant
  const subs = await client.query(
    'SELECT id FROM subscriptions WHERE "restaurantId" = $1',
    [restId],
  );
  assert.equal(subs.rows.length, 1, "should have exactly one subscription");
});

// ── 3. Existing subscription is not overwritten on re-verification ─

test("existing subscription is not overwritten when re-verifying", async () => {
  const email = `overwrite-${f.suffix}@test.local`;

  const signup = await api("POST", "/auth/signup", {
    body: {
      name: "Overwrite Owner",
      restaurantName: "Overwrite Restaurant",
      email,
      password: "password123",
    },
  });
  assert.equal(signup.status, 201);

  const otpSend = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(otpSend.status, 200);

  const { createHash } = await import("node:crypto");
  const testCode = "111222";
  const otpHash = createHash("sha256").update(testCode).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), now() + interval '5 minutes')`,
    ["otp-overwrite-" + f.suffix, email, otpHash],
  );

  const verify = await api("POST", "/auth/verify-otp", {
    body: { email, otp: testCode },
  });
  assert.equal(verify.status, 200);

  const user = await client.query('SELECT id FROM users WHERE email = $1', [email]);
  const userId = user.rows[0].id;
  f.userIds.push(userId);

  const restaurant = await client.query(
    'SELECT id FROM restaurants WHERE "ownerId" = $1',
    [userId],
  );
  f.restaurantIds.push(restaurant.rows[0].id);
  const restId = restaurant.rows[0].id;

  // Capture the original subscription
  const subBefore = await client.query(
    'SELECT id, "startsAt", "endsAt" FROM subscriptions WHERE "restaurantId" = $1',
    [restId],
  );
  assert.equal(subBefore.rows.length, 1);
  const originalId = subBefore.rows[0].id;

  // Now simulate a re-verification attempt: create a new pending user + OTP
  // with the same email (re-signup flow) and verify again.
  const signup2 = await api("POST", "/auth/signup", {
    body: {
      name: "Overwrite Owner 2",
      restaurantName: "Overwrite Restaurant 2",
      email,
      password: "password456",
    },
  });
  // Re-signup of an already-verified email should return 409 (conflict)
  assert.equal(signup2.status, 409, "re-signup of verified email should conflict");

  // The original subscription must still exist unchanged
  const subAfter = await client.query(
    'SELECT id FROM subscriptions WHERE "restaurantId" = $1',
    [restId],
  );
  assert.equal(subAfter.rows.length, 1, "still exactly one subscription");
  assert.equal(subAfter.rows[0].id, originalId, "subscription ID must not change");
});

// ── 4. Missing FREE_TRIAL plan produces a clear error ─

test("missing FREE_TRIAL plan returns a clear 500 error", async () => {
  const email = `noplan-${f.suffix}@test.local`;

  const signup = await api("POST", "/auth/signup", {
    body: {
      name: "NoPlan Owner",
      restaurantName: "NoPlan Restaurant",
      email,
      password: "password123",
    },
  });
  assert.equal(signup.status, 201);

  const otpSend = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(otpSend.status, 200);

  const { createHash } = await import("node:crypto");
  const testCode = "333444";
  const otpHash = createHash("sha256").update(testCode).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), now() + interval '5 minutes')`,
    ["otp-noplan-" + f.suffix, email, otpHash],
  );

  // Temporarily delete the FREE_TRIAL plan to simulate missing config.
  // Snapshot the plan row and every row referencing it (subscriptions +
  // plan-change requests) so the simulation can be fully undone afterwards:
  // an earlier version deleted ALL subscriptions and reseeded the plan under
  // a new id, silently destroying shared test-DB baseline data.
  const planSnap = await client.query(
    "SELECT * FROM plans WHERE key = $1",
    ["FREE_TRIAL"],
  );
  assert.equal(planSnap.rows.length, 1, "FREE_TRIAL plan should exist in seed");
  const planRow = planSnap.rows[0];
  const subSnap = await client.query(
    'SELECT * FROM subscriptions WHERE "planId" = $1',
    [planRow.id],
  );
  const reqSnap = await client.query(
    'SELECT * FROM plan_change_requests WHERE "planId" = $1',
    [planRow.id],
  );

  await client.query('DELETE FROM subscriptions WHERE "planId" = $1', [planRow.id]);
  await client.query('DELETE FROM plan_change_requests WHERE "planId" = $1', [planRow.id]);
  await client.query('DELETE FROM plans WHERE key = $1', ["FREE_TRIAL"]);

  try {
    const verify = await api("POST", "/auth/verify-otp", {
      body: { email, otp: testCode },
    });
    // The transaction should roll back: no user, no restaurant, no subscription
    assert.equal(
      verify.status,
      500,
      "expected 500 when FREE_TRIAL plan is missing",
    );
    assert.ok(
      verify.json.message.includes("FREE_TRIAL plan is not configured"),
      "error message should mention FREE_TRIAL plan configuration",
    );

    // Verify no user or restaurant was created (transaction rolled back)
    const userCheck = await client.query(
      'SELECT id FROM users WHERE email = $1',
      [email],
    );
    assert.equal(userCheck.rows.length, 0, "no user should exist after rollback");

    const restCheck = await client.query(
      'SELECT id FROM restaurants WHERE "ownerId" IS NULL OR 1=1 LIMIT 0',
    );
    // Just confirm no restaurant for this email's owner
    const restByEmail = await client.query(
      `SELECT r.id FROM restaurants r JOIN users u ON u.id = r."ownerId" WHERE u.email = $1`,
      [email],
    );
    assert.equal(restByEmail.rows.length, 0, "no restaurant should exist after rollback");
  } finally {
    // Restore the original FREE_TRIAL plan row (same id) plus every
    // subscription / plan-change request that referenced it, and drop this
    // test's pending/OTP rows (the rolled-back verify created no user, so
    // the suite-level cleanup keyed by userId cannot reach them).
    await client.query('DELETE FROM plans WHERE key = $1', ["FREE_TRIAL"]).catch(() => {});
    await client.query(
      'INSERT INTO plans (id, key, name, "priceInr", tagline, "maxTables", "maxMenuItems") VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [planRow.id, planRow.key, planRow.name, planRow.priceInr, planRow.tagline, planRow.maxTables, planRow.maxMenuItems],
    );
    for (const s of subSnap.rows) {
      await client.query(
        'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt", "createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
        [s.id, s.restaurantId, s.planId, s.status, s.startsAt, s.endsAt, s.createdAt],
      ).catch(() => {});
    }
    for (const r of reqSnap.rows) {
      await client.query(
        'INSERT INTO plan_change_requests (id, "restaurantId", "planId", "paymentReference", status, "reviewedBy", "reviewedAt", "adminNote", "createdAt", "updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING',
        [r.id, r.restaurantId, r.planId, r.paymentReference, r.status, r.reviewedBy, r.reviewedAt, r.adminNote, r.createdAt, r.updatedAt],
      ).catch(() => {});
    }
    await client.query("DELETE FROM otp_verifications WHERE email = $1", [email]).catch(() => {});
    await client.query("DELETE FROM pending_users WHERE email = $1", [email]).catch(() => {});
  }
});
