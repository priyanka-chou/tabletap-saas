import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import "dotenv/config";

/**
 * PHASE 6 — Super Admin & Billing (live API + PostgreSQL):
 *   1. Admin auth: real operator login, wrong password, missing/invalid/
 *      expired tokens, owner + STAFF 403s.
 *   2/3. Restaurant suspend/reactivate persistence + suspended-owner gate;
 *      /api/admin/activity statistics verified against live DB counts.
 *   4/5. Plan-change requests: invalid plan, duplicate-race safety, approve
 *      (activates), reject (no-op), already-reviewed 400s; expiry gate with
 *      synthetic dates + admin-assignment recovery. No payment provider is
 *      integrated by design: activation is manual after operator review.
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101):
 *   node --test test/phase6-admin-billing.test.mjs
 *
 * Fixtures are synthetic (p6-prefixed) and removed in test.after. The
 * pre-existing operator fixture (users.id = 'test-operator-1', documented
 * in phase3-8-sprint.e2e.mjs) is used read-only for the real-login check.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";
const SECRET = process.env.JWT_SECRET;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = "TestOperator123!"; // synthetic operator, see header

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
  if (!ADMIN_EMAIL) throw new Error("ADMIN_EMAIL must be set in backend/.env for Phase 6 tests.");
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const fx = { plans: {} };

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

function mint(claims, opts = {}) {
  return jwt.sign(claims, SECRET, { expiresIn: "10m", ...opts });
}

async function seedOwner(key, { withSub = true } = {}) {
  const userId = `p6user${key}_${suffix}`;
  const email = `p6${key}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now())",
    [userId, `P6 ${key}`, email],
  );
  const restId = `p6rest${key}_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,\'Active\', now())',
    [restId, userId, `P6 ${key} Diner ${suffix}`, `p6-${key}-${suffix}`],
  );
  let subId = null;
  if (withSub) {
    const now = new Date();
    const r = await client.query(
      'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,\'TRIALING\',$4,$5) RETURNING id',
      [`p6sub${key}_${suffix}`, restId, fx.plans.FREE_TRIAL.id, now, new Date(now.getTime() + 14 * 864e5)],
    );
    subId = r.rows[0].id;
  }
  const token = mint({ id: userId, name: `P6 ${key}`, email, role: "OWNER" });
  return { userId, email, restId, subId, token };
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set in .env");

  const plans = await client.query("SELECT id, key FROM plans");
  for (const p of plans.rows) fx.plans[p.key] = p;
  assert.ok(fx.plans.FREE_TRIAL && fx.plans.BASIC && fx.plans.PRO, "plan catalog must be seeded");

  const adminRow = await client.query("SELECT id FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  assert.equal(adminRow.rows.length, 1, "operator fixture user must exist");
  fx.adminId = adminRow.rows[0].id;
  fx.adminJwt = mint({ id: fx.adminId, name: "Operator", email: ADMIN_EMAIL, role: "OWNER" });

  fx.ownerA = await seedOwner("A");
  fx.ownerB = await seedOwner("B", { withSub: false });
});

test.after(async () => {
  try {
    for (const o of [fx.ownerA, fx.ownerB]) {
      if (!o) continue;
      await client.query('DELETE FROM plan_change_requests WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1 AND id LIKE \'p6rest%\'', [o.restId]).catch(() => {});
      await client.query("DELETE FROM users WHERE id = $1 AND id LIKE 'p6user%'", [o.userId]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

// ───────────────────────── 1. Admin authentication ─────────────────────────

test("1a. configured admin can really log in; wrong password is rejected (401)", async () => {
  const ok = await api("POST", "/auth/login", { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  assert.equal(ok.status, 200, `admin login: ${ok.status} ${ok.text.slice(0, 200)}`);
  const claims = jwt.decode(ok.json.data.token);
  assert.equal(claims.email.toLowerCase(), ADMIN_EMAIL.toLowerCase());
  assert.equal(claims.id, fx.adminId);

  const bad = await api("POST", "/auth/login", { body: { email: ADMIN_EMAIL, password: "definitely-wrong" } });
  assert.equal(bad.status, 401, `wrong admin password: expected 401, got ${bad.status}`);
});

test("1b. admin endpoints reject missing, garbage and expired tokens (401); owner/staff get 403", async () => {
  const noTok = await api("GET", "/admin/restaurants");
  assert.equal(noTok.status, 401, `no token: expected 401, got ${noTok.status}`);

  const garbage = await api("GET", "/admin/restaurants", { token: "not-a-real-jwt" });
  assert.equal(garbage.status, 401, `garbage token: expected 401, got ${garbage.status}`);

  const expired = jwt.sign(
    { id: fx.adminId, name: "Operator", email: ADMIN_EMAIL, role: "OWNER" },
    SECRET,
    { expiresIn: "-10s" },
  );
  const exp = await api("GET", "/admin/restaurants", { token: expired });
  assert.equal(exp.status, 401, `expired token: expected 401, got ${exp.status}`);

  const owner = await api("GET", "/admin/restaurants", { token: fx.ownerA.token });
  assert.equal(owner.status, 403, `ordinary owner: expected 403, got ${owner.status}`);

  const staffJwt = mint({ id: fx.ownerB.userId, name: "P6 B", email: fx.ownerB.email, role: "STAFF" });
  const staff = await api("GET", "/admin/restaurants", { token: staffJwt });
  assert.equal(staff.status, 403, `staff role: expected 403, got ${staff.status}`);
});

// ───────────────────────── 3. Admin dashboard statistics ─────────────────────────

test("3a. /admin/activity statistics match live DB counts exactly (no hardcoded values)", async () => {
  const res = await api("GET", "/admin/activity", { token: fx.adminJwt });
  assert.equal(res.status, 200, `activity: ${res.status} ${res.text.slice(0, 200)}`);
  const d = res.json.data;

  const now = new Date();
  const ago30 = new Date(now.getTime() - 30 * 864e5);
  const [rc, sc, ac, ec, oc] = await Promise.all([
    client.query("SELECT count(*)::int n FROM restaurants"),
    client.query("SELECT count(*)::int n FROM restaurants WHERE status = 'Suspended'"),
    client.query(
      "SELECT count(*)::int n FROM subscriptions WHERE status IN ('ACTIVE','TRIALING') AND (\"endsAt\" IS NULL OR \"endsAt\" >= $1)",
      [now],
    ),
    client.query(
      "SELECT count(*)::int n FROM subscriptions WHERE status IN ('EXPIRED','CANCELLED') OR \"endsAt\" < $1",
      [now],
    ),
    client.query(
      "SELECT count(*)::int n, COALESCE(sum(total),0)::int s FROM orders WHERE \"placedAt\" >= $1 AND status <> 'Cancelled'",
      [ago30],
    ),
  ]);
  assert.equal(d.restaurantCount, rc.rows[0].n, "restaurantCount must equal DB count");
  assert.equal(d.suspendedRestaurantCount, sc.rows[0].n, "suspended count must equal DB count");
  assert.equal(d.activeSubscriptionCount, ac.rows[0].n, "active sub count must equal DB derivation");
  assert.equal(d.expiredSubscriptionCount, ec.rows[0].n, "expired sub count must equal DB derivation");
  assert.equal(d.recentOrders30d, oc.rows[0].n, "30d orders must equal DB count");
  assert.equal(d.recentRevenue30d, oc.rows[0].s, "30d revenue must equal DB sum");
  assert.equal(d.adminConfigured, true);
  assert.ok(!res.text.includes(ADMIN_EMAIL), "activity response must never expose the admin address");
});

test("3b. /admin/subscriptions lists fixture subscription with its plan", async () => {
  const res = await api("GET", "/admin/subscriptions", { token: fx.adminJwt });
  assert.equal(res.status, 200, `admin subscriptions: ${res.status}`);
  const mine = res.json.data.find((s) => s.restaurantId === fx.ownerB.restId);
  assert.equal(mine, undefined, "ownerB fixture has no subscription row yet");
  const a = res.json.data.find((s) => s.restaurantId === fx.ownerA.restId);
  assert.ok(a, "ownerA fixture subscription must be listed");
  assert.equal(a.plan.key, "FREE_TRIAL");
  assert.equal(a.status, "TRIALING");
});

// ───────────────────────── 2. Suspend / reactivate ─────────────────────────

test("2a. suspend persists in DB and blocks the owner immediately; reactivate restores access", async () => {
  const before = await api("GET", "/menu", { token: fx.ownerA.token });
  assert.equal(before.status, 200, `owner before suspend: ${before.status}`);

  const susp = await api("PATCH", `/admin/restaurants/${fx.ownerA.restId}/status`, {
    token: fx.adminJwt, body: { status: "Suspended" },
  });
  assert.equal(susp.status, 200, `suspend: ${susp.status} ${susp.text.slice(0, 200)}`);
  const row = await client.query("SELECT status FROM restaurants WHERE id = $1", [fx.ownerA.restId]);
  assert.equal(row.rows[0].status, "Suspended", "suspension must persist in PostgreSQL");

  const blocked = await api("GET", "/menu", { token: fx.ownerA.token });
  assert.equal(blocked.status, 403, `suspended owner menu: expected 403, got ${blocked.status}`);

  const blockedBilling = await api("GET", "/subscription", { token: fx.ownerA.token });
  assert.equal(blockedBilling.status, 403, `suspended owner subscription: expected 403, got ${blockedBilling.status}`);

  const badStatus = await api("PATCH", `/admin/restaurants/${fx.ownerA.restId}/status`, {
    token: fx.adminJwt, body: { status: "Banned" },
  });
  assert.equal(badStatus.status, 400, `invalid status: expected 400, got ${badStatus.status}`);

  const missing = await api("PATCH", "/admin/restaurants/p6-does-not-exist/status", {
    token: fx.adminJwt, body: { status: "Suspended" },
  });
  assert.equal(missing.status, 404, `unknown restaurant: expected 404, got ${missing.status}`);

  const back = await api("PATCH", `/admin/restaurants/${fx.ownerA.restId}/status`, {
    token: fx.adminJwt, body: { status: "Active" },
  });
  assert.equal(back.status, 200, `reactivate: ${back.status}`);
  const row2 = await client.query("SELECT status FROM restaurants WHERE id = $1", [fx.ownerA.restId]);
  assert.equal(row2.rows[0].status, "Active");

  const after = await api("GET", "/menu", { token: fx.ownerA.token });
  assert.equal(after.status, 200, `owner after reactivate: expected 200, got ${after.status}`);
});

// ───────────────────────── 4/5. Plan requests, approval, expiry ─────────────────────────

test("4a. invalid/missing planKey rejected (400); valid request is PENDING and does not alter the subscription", async () => {
  const unknown = await api("POST", "/subscription/request-change", {
    token: fx.ownerA.token, body: { planKey: "GOLD" },
  });
  assert.equal(unknown.status, 400, `unknown planKey: expected 400, got ${unknown.status}: ${unknown.text.slice(0, 200)}`);

  const missing = await api("POST", "/subscription/request-change", {
    token: fx.ownerA.token, body: {},
  });
  assert.equal(missing.status, 400, `missing planKey: expected 400, got ${missing.status}`);

  const ok = await api("POST", "/subscription/request-change", {
    token: fx.ownerA.token, body: { planKey: "BASIC", paymentReference: "p6-ref-1" },
  });
  assert.equal(ok.status, 201, `request BASIC: ${ok.status} ${ok.text.slice(0, 200)}`);
  fx.requestA = ok.json.data;

  const sub = await client.query('SELECT "planId", status FROM subscriptions WHERE "restaurantId" = $1', [fx.ownerA.restId]);
  assert.equal(sub.rows[0].planId, fx.plans.FREE_TRIAL.id, "request alone must not change the plan");
  assert.equal(sub.rows[0].status, "TRIALING");
});

test("4b. concurrent duplicate requests create exactly one PENDING row (201 + 409)", async () => {
  const [r1, r2] = await Promise.all([
    api("POST", "/subscription/request-change", { token: fx.ownerB.token, body: { planKey: "PRO" } }),
    api("POST", "/subscription/request-change", { token: fx.ownerB.token, body: { planKey: "PRO" } }),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], `duplicate race must yield one 201 and one 409, got ${statuses}`);
  const rows = await client.query(
    'SELECT count(*)::int n FROM plan_change_requests WHERE "restaurantId" = $1 AND status = \'PENDING\'',
    [fx.ownerB.restId],
  );
  assert.equal(rows.rows[0].n, 1, "exactly one PENDING request may exist");
  fx.requestB = (r1.status === 201 ? r1 : r2).json.data;
});

test("4c. admin approval activates BASIC with a ~30-day window; re-approval is 400; requests stay tenant-isolated", async () => {
  const approved = await api("POST", `/admin/plan-change-requests/${fx.requestA.id}/approve`, {
    token: fx.adminJwt, body: {},
  });
  assert.equal(approved.status, 200, `approve: ${approved.status} ${approved.text.slice(0, 300)}`);

  const sub = await client.query(
    'SELECT "planId", status, "endsAt" FROM subscriptions WHERE "restaurantId" = $1',
    [fx.ownerA.restId],
  );
  assert.equal(sub.rows[0].planId, fx.plans.BASIC.id);
  assert.equal(sub.rows[0].status, "ACTIVE");
  const days = (new Date(sub.rows[0].endsAt).getTime() - Date.now()) / 864e5;
  assert.ok(days > 28 && days <= 31, `BASIC window must be ~30 days, got ${days.toFixed(1)}d`);

  const again = await api("POST", `/admin/plan-change-requests/${fx.requestA.id}/approve`, {
    token: fx.adminJwt, body: {},
  });
  assert.equal(again.status, 400, `re-approve: expected 400, got ${again.status}`);

  const bList = await api("GET", "/subscription/requests", { token: fx.ownerB.token });
  assert.equal(bList.status, 200);
  const bReqs = bList.json.data;
  assert.ok(!bReqs.some((r) => r.id === fx.requestA.id), "ownerB must never see ownerA's request");
});

test("4d. rejection requires a reason, leaves the subscription untouched, and cannot be approved afterwards", async () => {
  const noNote = await api("POST", `/admin/plan-change-requests/${fx.requestB.id}/reject`, {
    token: fx.adminJwt, body: {},
  });
  assert.equal(noNote.status, 400, `reject without note: expected 400, got ${noNote.status}`);

  const rejected = await api("POST", `/admin/plan-change-requests/${fx.requestB.id}/reject`, {
    token: fx.adminJwt, body: { adminNote: "payment not received" },
  });
  assert.equal(rejected.status, 200, `reject: ${rejected.status}`);

  const sub = await client.query('SELECT count(*)::int n FROM subscriptions WHERE "restaurantId" = $1', [fx.ownerB.restId]);
  assert.equal(sub.rows[0].n, 0, "rejection must not create/alter a subscription for ownerB");

  const approveRejected = await api("POST", `/admin/plan-change-requests/${fx.requestB.id}/approve`, {
    token: fx.adminJwt, body: {},
  });
  assert.equal(approveRejected.status, 400, `approve rejected request: expected 400, got ${approveRejected.status}`);
});

test("5a. expired subscription (synthetic past endsAt) blocks paid features but not billing; admin re-assign restores access", async () => {
  await client.query(
    'UPDATE subscriptions SET "endsAt" = now() - interval \'1 day\' WHERE "restaurantId" = $1',
    [fx.ownerA.restId],
  );

  const menu = await api("GET", "/menu", { token: fx.ownerA.token });
  assert.equal(menu.status, 403, `expired owner menu: expected 403, got ${menu.status}`);

  const mine = await api("GET", "/subscription", { token: fx.ownerA.token });
  assert.equal(mine.status, 200, `expired owner billing view: expected 200, got ${mine.status}`);
  assert.equal(mine.json.data.status, "EXPIRED");

  const plans = await api("GET", "/plans");
  assert.equal(plans.status, 200, "plans catalog stays reachable for renewal");

  const assign = await api("POST", `/admin/restaurants/${fx.ownerA.restId}/plan`, {
    token: fx.adminJwt, body: { planKey: "FREE_TRIAL" },
  });
  assert.equal(assign.status, 200, `admin re-assign: ${assign.status} ${assign.text.slice(0, 200)}`);

  const menu2 = await api("GET", "/menu", { token: fx.ownerA.token });
  assert.equal(menu2.status, 200, `owner after re-assign: expected 200, got ${menu2.status}`);
});
