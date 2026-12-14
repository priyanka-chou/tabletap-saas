import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { createHash, randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 13 — genuine concurrency + correctness regression tests (live,
 * isolated stack: backend :3101, database tabletap_test_audit):
 *
 * OTP (seeded rows only for verify paths; NO email is ever sent — the
 * resend test relies on the server's development fallback with Brevo
 * disabled by the Phase 13 launcher):
 *   1. Parallel correct signup-OTP verification redeems exactly once.
 *   2. Parallel wrong codes cannot bypass the 5-attempt lockout.
 *   3. Expired OTPs stay invalid under parallel correct submissions.
 *   4. Parallel resends: exactly one issues, the rest get cooldown 429.
 *   5. Reset-OTP verification redeems once; parallel reset-password with
 *      the same token succeeds exactly once (single-use).
 *
 * Owner orders:
 *   6. Catalog lines are DB-priced (client price/name ignored); manual
 *      lines keep owner pricing; tax rounding is exact.
 *   7. Discount > subtotal (400) and quantity 21 (400) create nothing;
 *      a foreign menuItemId (404) does not flip the table.
 *   8. Parallel orders on one table: all commit, numbers unique, table
 *      ends Occupied exactly once-state.
 *
 * Admin approvals:
 *   9. Parallel approvals of one request: exactly one wins.
 *   10. Parallel approve+reject: exactly one terminal state, and the
 *       subscription reflects it (XOR consistency).
 *   11. Parallel direct plan assigns: idempotent upsert, one row.
 *
 * Pagination guards (400s) are covered in the unit suite; tenant
 * isolation is covered by existing suites.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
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
  if (!ADMIN_EMAIL) throw new Error("ADMIN_EMAIL must be set in backend/.env for Phase 13 tests.");
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const fx = { planIds: {} };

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

const key32 = () => randomBytes(16).toString("hex");
const future = (d) => new Date(Date.now() + d * 864e5);

async function seedOtp(email, type, code, { attempts = 0, expiresInMin = 5, createdAgoSec = 0 } = {}) {
  const id = `p13otp${randomBytes(4).toString("hex")}`;
  // Dates are computed in JS and passed as explicit UTC wall-time strings
  // (never SQL now(), never raw Date params): Prisma DateTime columns are
  // timezone-naive and Prisma writes UTC wall time, while node-pg would
  // serialize a Date param from local components — mixing the two shifts
  // the instant Prisma reads back by the local UTC offset.
  const fmt = (d) => d.toISOString().slice(0, 23);
  const createdAt = fmt(new Date(Date.now() - createdAgoSec * 1000));
  const expiresAt = fmt(new Date(Date.now() + expiresInMin * 60_000));
  await client.query(
    'INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt") VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [id, email, sha256(code), type, attempts, createdAt, expiresAt],
  );
  return id;
}

async function seedOwnerRest(key, { subStatus = "TRIALING", planKey = "FREE_TRIAL", settings = null } = {}) {
  const userId = `p13user${key}_${suffix}`;
  const email = `p13${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now())",
    [userId, `P13 ${key}`, email],
  );
  const restId = `p13rest${key}_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, settings, "updatedAt") VALUES ($1,$2,$3,$4,\'Active\',$5, now())',
    [restId, userId, `P13 ${key}`, `p13-${key.toLowerCase()}-${suffix}`, settings ? JSON.stringify(settings) : null],
  );
  await client.query(
    'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,$4, now(), $5)',
    [`p13sub${key}_${suffix}`, restId, fx.planIds[planKey], subStatus, future(14)],
  );
  const token = jwt.sign({ id: userId, name: `P13 ${key}`, email, role: "OWNER" }, SECRET, { expiresIn: "10m" });
  return { userId, email, restId, token };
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
});

test.after(async () => {
  try {
    const restIds = Object.values(fx)
      .filter((v) => v && typeof v === "object" && v.restId)
      .map((v) => v.restId);
    // Admin target restaurants seeded inline below are tracked via fx.
    for (const restId of restIds) {
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [restId]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [restId]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [restId]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [restId]).catch(() => {});
      await client.query('DELETE FROM plan_change_requests WHERE "restaurantId" = $1', [restId]).catch(() => {});
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [restId]).catch(() => {});
    }
    for (const v of Object.values(fx)) {
      if (v && typeof v === "object" && v.userId) {
        await client.query("DELETE FROM users WHERE id = $1", [v.userId]).catch(() => {});
      }
    }
    // OTP-test residue by synthetic emails + standalone users.
    await client.query("DELETE FROM otp_verifications WHERE email LIKE 'p13%@test.local'").catch(() => {});
    await client.query("DELETE FROM pending_users WHERE email LIKE 'p13%@test.local'").catch(() => {});
    await client.query("DELETE FROM used_reset_tokens WHERE email LIKE 'p13%@test.local'").catch(() => {});
    for (const uid of [fx.signupUserId, fx.resetUserId]) {
      if (uid) await client.query("DELETE FROM users WHERE id = $1", [uid]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

// ─── OTP concurrency ────────────────────────────────────────────────────────

test("otp: parallel correct signup verifications redeem exactly once", async () => {
  const email = `p13signup_${suffix}@test.local`;
  await client.query(
    "INSERT INTO pending_users (id, name, email, password, \"restaurantName\") VALUES ($1,'P13 Signup',$2,'x','P13 Signup Rest')",
    [`p13pend_${suffix}`, email],
  );
  await seedOtp(email, "REGISTRATION", "123456");

  const results = await Promise.all(
    Array.from({ length: 6 }, () => api("POST", "/auth/verify-otp", { body: { email, otp: "123456" } })),
  );
  const successes = results.filter((r) => r.status < 300);
  assert.equal(successes.length, 1, `exactly one redemption expected, got ${JSON.stringify(results.map((r) => r.status))}`);

  const user = await client.query("SELECT id FROM users WHERE email = $1", [email]);
  assert.equal(user.rows.length, 1);
  fx.signupUserId = user.rows[0].id;
  const rest = await client.query('SELECT id FROM restaurants WHERE "ownerId" = $1', [fx.signupUserId]);
  assert.equal(rest.rows.length, 1);
  fx.signupRest = { restId: rest.rows[0].id };
  const otpLeft = await client.query("SELECT id FROM otp_verifications WHERE email = $1", [email]);
  assert.equal(otpLeft.rows.length, 0, "OTP must be consumed");
});

test("otp: parallel wrong codes cannot bypass the 5-attempt lockout", async () => {
  const email = `p13wrong_${suffix}@test.local`;
  await seedOtp(email, "REGISTRATION", "222222");

  const results = await Promise.all(
    Array.from({ length: 10 }, () => api("POST", "/auth/verify-otp", { body: { email, otp: "999999" } })),
  );
  assert.equal(results.filter((r) => r.status < 300).length, 0, "no wrong code may succeed");
  const locked = results.filter((r) => r.status === 429);
  assert.equal(locked.length, 1, `exactly one lockout response expected, got ${JSON.stringify(results.map((r) => r.status))}`);
  const otpLeft = await client.query("SELECT id FROM otp_verifications WHERE email = $1 AND type = 'REGISTRATION'", [email]);
  assert.equal(otpLeft.rows.length, 0, "OTP must be discarded after the attempt limit");
});

test("otp: expired codes stay invalid under parallel correct submissions", async () => {
  const email = `p13expired_${suffix}@test.local`;
  await seedOtp(email, "REGISTRATION", "333333", { expiresInMin: -5 });

  const results = await Promise.all(
    Array.from({ length: 3 }, () => api("POST", "/auth/verify-otp", { body: { email, otp: "333333" } })),
  );
  for (const r of results) {
    assert.equal(r.status, 400);
    assert.match(r.json?.message ?? r.text, /expired/i);
  }
});

test("otp: parallel resends — exactly one issues, the rest hit the cooldown", async () => {
  const email = `p13resend_${suffix}@test.local`;
  // Previous code issued 31s ago → cooldown has JUST elapsed for one sender.
  await seedOtp(email, "REGISTRATION", "444444", { createdAgoSec: 31 });

  const results = await Promise.all(
    Array.from({ length: 5 }, () => api("POST", "/auth/send-otp", { body: { email } })),
  );
  const oks = results.filter((r) => r.status < 300);
  const cooldowns = results.filter((r) => r.status === 429);
  assert.equal(oks.length, 1, `expected exactly one issued code, got ${JSON.stringify(results.map((r) => r.status + ":" + (r.json?.message ?? "")))}`);
  assert.equal(cooldowns.length, 4);
  const rows = await client.query("SELECT id FROM otp_verifications WHERE email = $1 AND type = 'REGISTRATION'", [email]);
  assert.equal(rows.rows.length, 1, "exactly one live OTP row must remain");
});

test("reset: parallel verify redeems once; parallel reset succeeds exactly once", async () => {
  const email = `p13reset_${suffix}@test.local`;
  const userId = `p13resetuser_${suffix}`;
  const oldHash = await bcrypt.hash("oldpassword123", 10);
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P13 Reset',$2,$3,'OWNER', now())",
    [userId, email, oldHash],
  );
  fx.resetUserId = userId;
  await seedOtp(email, "RESET_PASSWORD", "654321");

  const verifies = await Promise.all(
    Array.from({ length: 5 }, () => api("POST", "/auth/verify-reset-otp", { body: { email, otp: "654321" } })),
  );
  const tokens = verifies.filter((r) => r.status < 300 && r.json?.data?.resetToken).map((r) => r.json.data.resetToken);
  assert.equal(tokens.length, 1, `exactly one reset token expected, got ${JSON.stringify(verifies.map((r) => r.status))}`);
  const resetToken = tokens[0];

  const resets = await Promise.all(
    Array.from({ length: 5 }, () =>
      api("POST", "/auth/reset-password", { body: { resetToken, password: "newpassword123" } }),
    ),
  );
  assert.equal(resets.filter((r) => r.status < 300).length, 1, `exactly one reset expected, got ${JSON.stringify(resets.map((r) => r.status))}`);

  const loginNew = await api("POST", "/auth/login", { body: { email, password: "newpassword123" } });
  assert.equal(loginNew.status, 200);
  const loginOld = await api("POST", "/auth/login", { body: { email, password: "oldpassword123" } });
  assert.equal(loginOld.status, 401);
});

// ─── Owner order pricing / transactions ─────────────────────────────────────

test("orders: catalog lines are DB-priced; manual lines keep owner pricing; tax rounds exactly", async () => {
  fx.owner = await seedOwnerRest("OWNER");
  const itemId = `p13item_${suffix}`;
  await client.query(
    'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,\'DB Dish\',\'Food\',500,true, now())',
    [itemId, fx.owner.restId],
  );
  fx.ownerItemId = itemId;

  const forged = await api("POST", "/orders", {
    auth: fx.owner.token,
    body: {
      items: [
        { name: "Forged Name", price: 1, quantity: 2, menuItemId: itemId },
        { name: "Manual Fries", price: 50, quantity: 1 },
      ],
      taxRate: 0.18,
      orderKey: key32(),
    },
  });
  assert.equal(forged.status, 201, forged.text.slice(0, 300));
  assert.equal(forged.json.data.subtotal, 1050, "2×500 (DB) + 1×50 (manual)");
  assert.equal(forged.json.data.tax, 189, "round(1050 × 0.18)");
  assert.equal(forged.json.data.total, 1239);
  const lines = await client.query('SELECT name, price, quantity FROM order_items WHERE "orderId" = $1 ORDER BY price DESC', [forged.json.data.id]);
  assert.equal(lines.rows[0].name, "DB Dish");
  assert.equal(lines.rows[0].price, 500);
});

test("orders: discount>subtotal and quantity>20 rejected; foreign item leaves table untouched", async () => {
  const tableId = `p13tbl${suffix}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,7,4,$3,true,\'Available\', now())',
    [tableId, fx.owner.restId, `p13qr_${suffix}`],
  );

  const overDiscountKey = key32();
  const overDiscount = await api("POST", "/orders", {
    auth: fx.owner.token,
    body: { items: [{ name: "Manual", price: 100, quantity: 1 }], discount: 101, orderKey: overDiscountKey },
  });
  assert.equal(overDiscount.status, 400);
  assert.match(overDiscount.json?.message ?? "", /Discount cannot exceed/);

  const overQty = await api("POST", "/orders", {
    auth: fx.owner.token,
    body: { items: [{ name: "Manual", price: 10, quantity: 21 }], orderKey: key32() },
  });
  assert.equal(overQty.status, 400);

  const foreign = await api("POST", "/orders", {
    auth: fx.owner.token,
    body: {
      tableId,
      items: [{ name: "Foreign", price: 1, quantity: 1, menuItemId: `foreign-${suffix}` }],
      orderKey: key32(),
    },
  });
  assert.equal(foreign.status, 404);

  const noRows = await client.query('SELECT id FROM orders WHERE "orderKey" = $1', [overDiscountKey]);
  assert.equal(noRows.rows.length, 0, "rejected discount order must not persist");
  const table = await client.query('SELECT status FROM tables WHERE id = $1', [tableId]);
  assert.equal(table.rows[0].status, "Available", "failed creations must not flip the table");
});

test("orders: parallel orders on one table all commit with unique numbers; table Occupied", async () => {
  const tableRow = await client.query('SELECT id FROM tables WHERE "restaurantId" = $1 LIMIT 1', [fx.owner.restId]);
  const tableId = tableRow.rows[0].id;

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      api("POST", "/orders", {
        auth: fx.owner.token,
        body: { tableId, items: [{ name: "Conc Dish", price: 10, quantity: 1 }], orderKey: key32() },
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status), [201, 201, 201, 201, 201], results.map((r) => r.text.slice(0, 120)).join(" | "));
  const numbers = results.map((r) => r.json.data.number);
  assert.equal(new Set(numbers).size, 5, `order numbers must be unique: ${numbers}`);
  const table = await client.query('SELECT status FROM tables WHERE id = $1', [tableId]);
  assert.equal(table.rows[0].status, "Occupied");
});

// ─── Admin approvals ────────────────────────────────────────────────────────

async function seedAdmin() {
  // The test DB may already contain the operator account (email =
  // ADMIN_EMAIL) from earlier suites — reuse it instead of colliding on
  // the unique email, and never register pre-existing rows for cleanup.
  const existing = await client.query(
    "SELECT id FROM users WHERE LOWER(email) = LOWER($1)",
    [ADMIN_EMAIL],
  );
  if (existing.rows.length > 0) {
    const adminUserId = existing.rows[0].id;
    const token = jwt.sign({ id: adminUserId, name: "Operator", email: ADMIN_EMAIL, role: "OWNER" }, SECRET, { expiresIn: "10m" });
    return { token, created: false };
  }
  const adminUserId = `p13adminuser_${suffix}`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P13 Operator',$2,'x','OWNER', now())",
    [adminUserId, ADMIN_EMAIL],
  );
  const restId = `p13adminrest_${suffix}`;
  const slug = `p13-admin-${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,\'P13 Operator Rest\',$3,\'Active\', now())',
    [restId, adminUserId, slug],
  );
  await client.query(
    'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,\'TRIALING\', now(), $4)',
    [`p13adminsub_${suffix}`, restId, fx.planIds.FREE_TRIAL, future(14)],
  );
  const token = jwt.sign({ id: adminUserId, name: "P13 Operator", email: ADMIN_EMAIL, role: "OWNER" }, SECRET, { expiresIn: "10m" });
  return { userId: adminUserId, restId, token, created: true };
}

async function seedPendingRequest(key, targetPlanKey) {
  const target = await seedOwnerRest(key);
  const reqId = `p13req${key}_${suffix}`;
  await client.query(
    'INSERT INTO plan_change_requests (id, "restaurantId", "planId", status, "updatedAt") VALUES ($1,$2,$3,\'PENDING\', now())',
    [reqId, target.restId, fx.planIds[targetPlanKey]],
  );
  return { ...target, reqId };
}

test("admin: parallel approvals — exactly one wins; subscription activated once-consistent", async () => {
  fx.admin = await seedAdmin();
  fx.targetA = await seedPendingRequest("TA", "BASIC");

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      api("POST", `/admin/plan-change-requests/${fx.targetA.reqId}/approve`, {
        auth: fx.admin.token,
        body: { adminNote: "verified" },
      }),
    ),
  );
  assert.equal(results.filter((r) => r.status === 200).length, 1, JSON.stringify(results.map((r) => r.status)));
  assert.equal(results.filter((r) => r.status === 400).length, 4);

  const req = await client.query('SELECT status FROM plan_change_requests WHERE id = $1', [fx.targetA.reqId]);
  assert.equal(req.rows[0].status, "APPROVED");
  const sub = await client.query(
    'SELECT s.status, p.key AS plan FROM subscriptions s JOIN plans p ON p.id = s."planId" WHERE s."restaurantId" = $1',
    [fx.targetA.restId],
  );
  assert.equal(sub.rows.length, 1);
  assert.equal(sub.rows[0].plan, "BASIC");
  assert.equal(sub.rows[0].status, "ACTIVE");

  const dup = await api("POST", `/admin/plan-change-requests/${fx.targetA.reqId}/approve`, {
    auth: fx.admin.token,
    body: {},
  });
  assert.equal(dup.status, 400, "sequential duplicate approval must stay rejected");
});

test("admin: parallel approve+reject leaves exactly one terminal state consistent with subscription", async () => {
  fx.targetB = await seedPendingRequest("TB", "PRO");

  const calls = [
    () => api("POST", `/admin/plan-change-requests/${fx.targetB.reqId}/approve`, { auth: fx.admin.token, body: {} }),
    () => api("POST", `/admin/plan-change-requests/${fx.targetB.reqId}/reject`, { auth: fx.admin.token, body: { adminNote: "not verified" } }),
    () => api("POST", `/admin/plan-change-requests/${fx.targetB.reqId}/approve`, { auth: fx.admin.token, body: {} }),
    () => api("POST", `/admin/plan-change-requests/${fx.targetB.reqId}/reject`, { auth: fx.admin.token, body: { adminNote: "not verified" } }),
  ];
  const results = await Promise.all(calls.map((fn) => fn()));
  assert.equal(results.filter((r) => r.status === 200).length, 1, JSON.stringify(results.map((r) => r.status)));

  const req = await client.query('SELECT status FROM plan_change_requests WHERE id = $1', [fx.targetB.reqId]);
  const sub = await client.query(
    'SELECT p.key AS plan FROM subscriptions s JOIN plans p ON p.id = s."planId" WHERE s."restaurantId" = $1',
    [fx.targetB.restId],
  );
  const terminal = req.rows[0].status;
  assert.ok(terminal === "APPROVED" || terminal === "REJECTED", `terminal state was ${terminal}`);
  if (terminal === "APPROVED") {
    assert.equal(sub.rows[0].plan, "PRO", "APPROVED must carry the PRO activation");
  } else {
    assert.equal(sub.rows[0].plan, "FREE_TRIAL", "REJECTED must not touch the subscription");
  }
});

test("admin: reject without a note is 400; parallel direct assigns stay one consistent row", async () => {
  fx.targetC = await seedPendingRequest("TC", "BASIC");
  const noNote = await api("POST", `/admin/plan-change-requests/${fx.targetC.reqId}/reject`, {
    auth: fx.admin.token,
    body: {},
  });
  assert.equal(noNote.status, 400);
  assert.match(noNote.json?.message ?? "", /rejection reason/i);

  const assigns = await Promise.all(
    Array.from({ length: 5 }, () =>
      api("POST", `/admin/restaurants/${fx.targetC.restId}/plan`, {
        auth: fx.admin.token,
        body: { planKey: "BASIC" },
      }),
    ),
  );
  assert.deepEqual(assigns.map((r) => r.status), [200, 200, 200, 200, 200], assigns.map((r) => r.text.slice(0, 120)).join(" | "));
  const subs = await client.query('SELECT id FROM subscriptions WHERE "restaurantId" = $1', [fx.targetC.restId]);
  assert.equal(subs.rows.length, 1);
});
