import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import "dotenv/config";

/**
 * E2E tests for the manual plan-activation workflow.
 *
 * These run against a *live* backend (http://localhost:3001) and the real
 * PostgreSQL database. Start the backend first:
 *
 *   npm run dev          (in backend/)
 *
 * Then:
 *
 *   node --test test/subscription-plan-activation.test.mjs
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
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

if (!SECRET) {
  console.error("JWT_SECRET is not set in backend/.env — cannot run this test.");
  process.exit(1);
}
if (!ADMIN_EMAIL) {
  console.error("ADMIN_EMAIL is not set in backend/.env — cannot run admin tests.");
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
  return jwt.sign({ id: userId, name: "Test User", email, role }, SECRET, {
    expiresIn: "5m",
  });
}

function adminTokenFor(userId) {
  return jwtFor(userId, ADMIN_EMAIL, "OWNER");
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const f = {
  suffix: "",
  userIds: [],
  restaurantIds: [],
};

async function seed() {
  await client.connect();
  f.suffix = Date.now().toString(36);
}

async function createOwner({ name, email, restaurantName }) {
  const userId = `user-${f.suffix}-${Math.random().toString(36).slice(2)}`;
  const restaurantId = `rest-${f.suffix}-${Math.random().toString(36).slice(2)}`;
  await client.query(
    `INSERT INTO "users" (id, name, email, password, role, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, 'OWNER', now(), now())`,
    [userId, name, email, "x"],
  );
  await client.query(
    `INSERT INTO "restaurants" (id, "ownerId", name, slug, status, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, 'Active', now(), now())`,
    [restaurantId, userId, restaurantName, `rest-${f.suffix}-${Math.random().toString(36).slice(2)}`],
  );
  // Free trial subscription (14 days).
  const trialPlan = await client.query(
    'SELECT id FROM "plans" WHERE key = $1',
    ["FREE_TRIAL"],
  );
  assert.equal(trialPlan.rows.length, 1, "FREE_TRIAL plan must be seeded");
  const endsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  await client.query(
    `INSERT INTO "subscriptions" (id, "restaurantId", "planId", status, "startsAt", "endsAt", "createdAt")
     VALUES ($1, $2, $3, 'TRIALING', now(), $4, now())`,
    [
      `sub-${f.suffix}-${Math.random().toString(36).slice(2)}`,
      restaurantId,
      trialPlan.rows[0].id,
      endsAt,
    ],
  );

  f.userIds.push(userId);
  f.restaurantIds.push(restaurantId);
  return { userId, restaurantId };
}

async function cleanUp() {
  try {
    for (const restaurantId of f.restaurantIds) {
      await client.query(
        'DELETE FROM "plan_change_requests" WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM "subscriptions" WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM "orders" WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM "order_items" WHERE "orderId" IN (SELECT id FROM "orders" WHERE "restaurantId" = $1)',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM "tables" WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM "menu_items" WHERE "restaurantId" = $1',
        [restaurantId],
      ).catch(() => {});
      await client.query('DELETE FROM "restaurants" WHERE id = $1', [restaurantId]).catch(() => {});
    }
    for (const userId of f.userIds) {
      await client.query(
        'DELETE FROM "otp_verifications" WHERE email IN (SELECT email FROM "users" WHERE id = $1)',
        [userId],
      ).catch(() => {});
      await client.query(
        'DELETE FROM "pending_users" WHERE email IN (SELECT email FROM "users" WHERE id = $1)',
        [userId],
      ).catch(() => {});
      await client.query('DELETE FROM "users" WHERE id = $1', [userId]).catch(() => {});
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

// ── 1. Dynamic plan listing ─────────────────────────────────────────────

test("GET /plans returns FREE_TRIAL, BASIC, PRO with correct prices", async () => {
  const res = await api("GET", "/plans");
  assert.equal(res.status, 200, "expected 200 for plans");
  assert.ok(Array.isArray(res.json.data), "plans should be an array");
  const keys = res.json.data.map((p) => p.key);
  assert.ok(keys.includes("FREE_TRIAL"), "FREE_TRIAL plan present");
  assert.ok(keys.includes("BASIC"), "BASIC plan present");
  assert.ok(keys.includes("PRO"), "PRO plan present");

  const byKey = Object.fromEntries(res.json.data.map((p) => [p.key, p]));
  assert.equal(byKey.FREE_TRIAL.priceInr, 0, "FREE_TRIAL is ₹0");
  assert.equal(byKey.BASIC.priceInr, 299, "BASIC is ₹299");
  assert.equal(byKey.PRO.priceInr, 799, "PRO is ₹799");
});

// ── 2. Owner cannot activate a paid plan directly ────────────────────────

test("unauthenticated request to change plan is rejected with 401", async () => {
  const res = await api("POST", "/subscription/request-change", {
    body: { planKey: "BASIC" },
  });
  assert.equal(res.status, 401, "unauthenticated request should be 401");
});

test("restaurant owner cannot activate a paid plan directly (403)", async () => {
  const { userId } = await createOwner({
    name: "Owner A",
    email: `ownera-${f.suffix}@test.local`,
    restaurantName: "Restaurant A",
  });
  const token = jwtFor(userId, `ownera-${f.suffix}@test.local`);

  const res = await api("POST", "/subscription/change", {
    body: { planKey: "BASIC" },
    auth: token,
  });
  assert.equal(
    res.status,
    403,
    "owner direct plan change should be 403, not a silent switch",
  );
});

test("authenticated owner can submit a plan change request (PENDING, no activation)", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner B",
    email: `ownerb-${f.suffix}@test.local`,
    restaurantName: "Restaurant B",
  });
  const token = jwtFor(userId, `ownerb-${f.suffix}@test.local`);

  const res = await api("POST", "/subscription/request-change", {
    body: { planKey: "BASIC", paymentReference: "UPI1234567890" },
    auth: token,
  });
  assert.equal(res.status, 201, "expected 201 for request submission");
  assert.equal(res.json.data.status, "PENDING", "request should be PENDING");
  assert.equal(res.json.data.paymentReference, "UPI1234567890");
  assert.equal(res.json.data.plan.key, "BASIC");

  // Subscription must NOT have been activated yet.
  const sub = await client.query(
    'SELECT s.status, p.key, p."priceInr" FROM "subscriptions" s JOIN "plans" p ON p.id = s."planId" WHERE s."restaurantId" = $1',
    [restaurantId],
  );
  assert.equal(sub.rows.length, 1);
  assert.equal(sub.rows[0].status, "TRIALING", "subscription should still be TRIALING");
  assert.equal(sub.rows[0].key, "FREE_TRIAL", "plan should still be FREE_TRIAL");
});

test("owner cannot submit a second request while one is pending (409)", async () => {
  const { userId } = await createOwner({
    name: "Owner C",
    email: `ownerc-${f.suffix}@test.local`,
    restaurantName: "Restaurant C",
  });
  const token = jwtFor(userId, `ownerc-${f.suffix}@test.local`);

  await api("POST", "/subscription/request-change", {
    body: { planKey: "BASIC" },
    auth: token,
  });

  const res = await api("POST", "/subscription/request-change", {
    body: { planKey: "PRO" },
    auth: token,
  });
  assert.equal(res.status, 409, "second request while pending should be 409");
});

// ── 3. Super admin can activate a plan ───────────────────────────────────

test("non-admin authenticated user cannot access admin plan endpoints (403)", async () => {
  const { userId } = await createOwner({
    name: "Owner D",
    email: `ownerd-${f.suffix}@test.local`,
    restaurantName: "Restaurant D",
  });
  const token = jwtFor(userId, `ownerd-${f.suffix}@test.local`);

  // Look up owner D's restaurant id.
  const rest = await client.query(
    'SELECT id FROM "restaurants" WHERE "ownerId" = $1',
    [userId],
  );
  const restaurantId = rest.rows[0].id;

  const assign = await api(
    "POST",
    `/admin/restaurants/${restaurantId}/plan`,
    { body: { planKey: "PRO" }, auth: token },
  );
  assert.equal(assign.status, 403, "non-admin admin endpoint should be 403");

  const approve = await api(
    "POST",
    `/admin/plan-change-requests/${rest.rows[0].id}/approve`,
    { body: {}, auth: token },
  );
  assert.equal(approve.status, 403, "approve endpoint should be 403 for non-admin");
});

test("super admin can directly assign a plan to a restaurant (manual activation)", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner E",
    email: `ownere-${f.suffix}@test.local`,
    restaurantName: "Restaurant E",
  });
  const adminToken = adminTokenFor(`admin-${f.suffix}`);

  const before = Date.now();
  const res = await api(
    "POST",
    `/admin/restaurants/${restaurantId}/plan`,
    { body: { planKey: "PRO" }, auth: adminToken },
  );
  assert.equal(res.status, 200, "expected 200 for admin plan assignment");
  assert.equal(res.json.data.plan.key, "PRO");
  assert.equal(res.json.data.status, "ACTIVE");

  const endsAt = new Date(res.json.data.endsAt).getTime();
  const startedAt = new Date(res.json.data.startsAt).getTime();
  assert.ok(startedAt >= before - 1000, "startsAt should be now");
  const diffDays = (endsAt - startedAt) / (24 * 60 * 60 * 1000);
  assert.ok(
    diffDays >= 29.9 && diffDays <= 30.1,
    `PRO plan should run ~30 days, got ${diffDays.toFixed(2)}`,
  );
});

test("super admin assigning FREE_TRIAL creates a 14-day TRIALING subscription", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner F",
    email: `ownerf-${f.suffix}@test.local`,
    restaurantName: "Restaurant F",
  });
  const adminToken = adminTokenFor(`adminf-${f.suffix}`);

  const res = await api(
    "POST",
    `/admin/restaurants/${restaurantId}/plan`,
    { body: { planKey: "FREE_TRIAL" }, auth: adminToken },
  );
  assert.equal(res.status, 200);
  assert.equal(res.json.data.status, "TRIALING");
  assert.equal(res.json.data.plan.key, "FREE_TRIAL");

  const endsAt = new Date(res.json.data.endsAt).getTime();
  const startedAt = new Date(res.json.data.startsAt).getTime();
  const diffDays = (endsAt - startedAt) / (24 * 60 * 60 * 1000);
  assert.ok(
    diffDays >= 13.9 && diffDays <= 14.1,
    `FREE_TRIAL should run 14 days, got ${diffDays.toFixed(2)}`,
  );
});

// ── 4. Approve / reject a pending owner request ──────────────────────────

test("super admin approves a pending request and activates the plan", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner G",
    email: `ownerg-${f.suffix}@test.local`,
    restaurantName: "Restaurant G",
  });
  const token = jwtFor(userId, `ownerg-${f.suffix}@test.local`);
  const adminToken = adminTokenFor(`adming-${f.suffix}`);

  // Owner submits a request.
  const req = await api("POST", "/subscription/request-change", {
    body: { planKey: "BASIC", paymentReference: "Cash counter 2" },
    auth: token,
  });
  assert.equal(req.status, 201);
  const requestId = req.json.data.id;

  // Admin lists pending requests and sees it.
  const list = await api("GET", "/admin/plan-change-requests?status=PENDING", {
    auth: adminToken,
  });
  assert.equal(list.status, 200);
  assert.ok(
    list.json.data.some((r) => r.id === requestId),
    "admin should see the pending request",
  );

  // Admin approves.
  const before = Date.now();
  const approve = await api(
    "POST",
    `/admin/plan-change-requests/${requestId}/approve`,
    { body: { adminNote: "Verified cash payment" }, auth: adminToken },
  );
  assert.equal(approve.status, 200, "approve should be 200");
  assert.equal(approve.json.data.request.status, "APPROVED");
  assert.equal(approve.json.data.subscription.status, "ACTIVE");
  assert.equal(approve.json.data.subscription.plan.key, "BASIC");

  const endsAt = new Date(approve.json.data.subscription.endsAt).getTime();
  const startedAt = new Date(approve.json.data.subscription.startsAt).getTime();
  assert.ok(startedAt >= before - 1000, "startsAt should be now");
  const diffDays = (endsAt - startedAt) / (24 * 60 * 60 * 1000);
  assert.ok(
    diffDays >= 29.9 && diffDays <= 30.1,
    `approved BASIC should run ~30 days, got ${diffDays.toFixed(2)}`,
  );
});

test("super admin rejects a pending request without activating", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner H",
    email: `ownerh-${f.suffix}@test.local`,
    restaurantName: "Restaurant H",
  });
  const token = jwtFor(userId, `ownerh-${f.suffix}@test.local`);
  const adminToken = adminTokenFor(`adminh-${f.suffix}`);

  const req = await api("POST", "/subscription/request-change", {
    body: { planKey: "PRO" },
    auth: token,
  });
  assert.equal(req.status, 201);
  const requestId = req.json.data.id;

  const reject = await api(
    "POST",
    `/admin/plan-change-requests/${requestId}/reject`,
    { body: { adminNote: "Payment not received" }, auth: adminToken },
  );
  assert.equal(reject.status, 200);
  assert.equal(reject.json.data.status, "REJECTED");

  // Subscription unchanged (still TRIALING / FREE_TRIAL).
  const sub = await client.query(
    'SELECT s.status, p.key FROM "subscriptions" s JOIN "plans" p ON p.id = s."planId" WHERE s."restaurantId" = $1',
    [restaurantId],
  );
  assert.equal(sub.rows[0].status, "TRIALING");
  assert.equal(sub.rows[0].key, "FREE_TRIAL");
});

test("rejecting without a reason is rejected (400)", async () => {
  const { userId } = await createOwner({
    name: "Owner I",
    email: `owneri-${f.suffix}@test.local`,
    restaurantName: "Restaurant I",
  });
  const token = jwtFor(userId, `owneri-${f.suffix}@test.local`);
  const adminToken = adminTokenFor(`admini-${f.suffix}`);

  const req = await api("POST", "/subscription/request-change", {
    body: { planKey: "BASIC" },
    auth: token,
  });
  assert.equal(req.status, 201);
  const requestId = req.json.data.id;

  const reject = await api(
    "POST",
    `/admin/plan-change-requests/${requestId}/reject`,
    { body: {}, auth: adminToken },
  );
  assert.equal(reject.status, 400, "reject without reason should be 400");
});

// ── 5. Restaurant-level isolation ────────────────────────────────────────

test("owner can only see their own plan-change requests", async () => {
  const { userId: aUserId } = await createOwner({
    name: "Owner A2",
    email: `ownera2-${f.suffix}@test.local`,
    restaurantName: "Restaurant A2",
  });
  const { userId: bUserId } = await createOwner({
    name: "Owner B2",
    email: `ownerb2-${f.suffix}@test.local`,
    restaurantName: "Restaurant B2",
  });

  const tokenA = jwtFor(aUserId, `ownera2-${f.suffix}@test.local`);
  const tokenB = jwtFor(bUserId, `ownerb2-${f.suffix}@test.local`);

  // Owner A submits a request.
  await api("POST", "/subscription/request-change", {
    body: { planKey: "BASIC" },
    auth: tokenA,
  });

  // Owner A sees their own request.
  const mineA = await api("GET", "/subscription/requests", { auth: tokenA });
  assert.equal(mineA.status, 200);
  assert.equal(mineA.json.data.length, 1, "owner A should see 1 request");

  // Owner B sees none (isolation).
  const mineB = await api("GET", "/subscription/requests", { auth: tokenB });
  assert.equal(mineB.status, 200);
  assert.equal(mineB.json.data.length, 0, "owner B should see 0 requests");
});

// ── 6. Cross-restaurant subscription isolation ───────────────────────────

test("owner cannot access another restaurant's subscription", async () => {
  const { userId: aUserId, restaurantId: aRestaurantId } = await createOwner({
    name: "Owner Iso A",
    email: `ownerisoa-${f.suffix}@test.local`,
    restaurantName: "Restaurant Iso A",
  });
  const { userId: bUserId, restaurantId: bRestaurantId } = await createOwner({
    name: "Owner Iso B",
    email: `ownerisob-${f.suffix}@test.local`,
    restaurantName: "Restaurant Iso B",
  });

  const tokenA = jwtFor(aUserId, `ownerisoa-${f.suffix}@test.local`);
  const tokenB = jwtFor(bUserId, `ownerisob-${f.suffix}@test.local`);

  // Admin puts restaurant B on a paid PRO plan.
  const adminToken = adminTokenFor(`adminiso-${f.suffix}`);
  const assign = await api(
    "POST",
    `/admin/restaurants/${bRestaurantId}/plan`,
    { body: { planKey: "PRO" }, auth: adminToken },
  );
  assert.equal(assign.status, 200);

  // Owner A's subscription view must still be their own (FREE_TRIAL),
  // never restaurant B's PRO subscription.
  const subA = await api("GET", "/subscription", { auth: tokenA });
  assert.equal(subA.status, 200);
  assert.equal(subA.json.data.planKey, "FREE_TRIAL");

  const subB = await api("GET", "/subscription", { auth: tokenB });
  assert.equal(subB.status, 200);
  assert.equal(subB.json.data.planKey, "PRO");
});

// ── 7. Invalid inputs ────────────────────────────────────────────────────

test("admin assigning an unknown plan returns 400", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner Invalid Plan",
    email: `ownerinvplan-${f.suffix}@test.local`,
    restaurantName: "Restaurant Invalid Plan",
  });
  const adminToken = adminTokenFor(`admininvplan-${f.suffix}`);

  const res = await api(
    "POST",
    `/admin/restaurants/${restaurantId}/plan`,
    { body: { planKey: "DOES_NOT_EXIST" }, auth: adminToken },
  );
  assert.equal(res.status, 400, "unknown plan should be 400");
});

test("admin assigning a plan to a non-existent restaurant returns 404", async () => {
  const adminToken = adminTokenFor(`admininvrest-${f.suffix}`);

  const res = await api(
    "POST",
    "/admin/restaurants/does-not-exist/plan",
    { body: { planKey: "PRO" }, auth: adminToken },
  );
  assert.equal(res.status, 404, "unknown restaurant should be 404");
});

test("admin assigning a plan with a missing planKey returns 400", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner No PlanKey",
    email: `ownernopk-${f.suffix}@test.local`,
    restaurantName: "Restaurant No PlanKey",
  });
  const adminToken = adminTokenFor(`adminnopk-${f.suffix}`);

  const res = await api(
    "POST",
    `/admin/restaurants/${restaurantId}/plan`,
    { body: {}, auth: adminToken },
  );
  assert.equal(res.status, 400, "missing planKey should be 400");
});

// ── 8. Subscription expiry enforcement ───────────────────────────────────

async function setSubscriptionEndsAt(restaurantId, endsAt) {
  await client.query(
    `UPDATE "subscriptions" SET status = 'EXPIRED', "endsAt" = $1 WHERE "restaurantId" = $2`,
    [endsAt, restaurantId],
  );
}

test("active subscription can access paid features (200)", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner Active",
    email: `owneractive-${f.suffix}@test.local`,
    restaurantName: "Restaurant Active",
  });
  const token = jwtFor(userId, `owneractive-${f.suffix}@test.local`);

  const res = await api("GET", "/menu", { auth: token });
  assert.equal(res.status, 200, "active subscription should access menu");
});

test("expired subscription is restricted from paid features (403)", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner Expired",
    email: `ownerexp-${f.suffix}@test.local`,
    restaurantName: "Restaurant Expired",
  });
  const token = jwtFor(userId, `ownerexp-${f.suffix}@test.local`);

  // Expire the subscription server-side (endsAt in the past).
  await setSubscriptionEndsAt(restaurantId, new Date(Date.now() - 86400000));

  const res = await api("GET", "/menu", { auth: token });
  assert.equal(
    res.status,
    403,
    "expired subscription should be blocked from menu",
  );
  assert.ok(
    typeof res.json.message === "string" &&
      res.json.message.toLowerCase().includes("expired"),
    "error message should mention expiry",
  );
});

test("expired trial (endsAt in the past) is restricted", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner Expired Trial",
    email: `ownerexptrial-${f.suffix}@test.local`,
    restaurantName: "Restaurant Expired Trial",
  });
  const token = jwtFor(userId, `ownerexptrial-${f.suffix}@test.local`);

  await setSubscriptionEndsAt(restaurantId, new Date(Date.now() - 1000));

  const res = await api("GET", "/tables", { auth: token });
  assert.equal(
    res.status,
    403,
    "expired trial should be blocked from tables",
  );
});

test("expired subscription can still access billing (plans + subscription)", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Owner Expired Billing",
    email: `ownerbill-${f.suffix}@test.local`,
    restaurantName: "Restaurant Expired Billing",
  });
  const token = jwtFor(userId, `ownerbill-${f.suffix}@test.local`);

  await setSubscriptionEndsAt(restaurantId, new Date(Date.now() - 86400000));

  const plans = await api("GET", "/plans", { auth: token });
  assert.equal(plans.status, 200, "expired owner can list plans");

  const sub = await api("GET", "/subscription", { auth: token });
  assert.equal(sub.status, 200, "expired owner can view subscription");
  assert.equal(sub.json.data.status, "EXPIRED");
});

test("expired subscription does not leak to another restaurant", async () => {
  const { userId: aUserId, restaurantId: aRestaurantId } = await createOwner({
    name: "Owner Iso A",
    email: `ownerisoea-${f.suffix}@test.local`,
    restaurantName: "Restaurant Iso A",
  });
  const { userId: bUserId, restaurantId: bRestaurantId } = await createOwner({
    name: "Owner Iso B",
    email: `ownerisoeb-${f.suffix}@test.local`,
    restaurantName: "Restaurant Iso B",
  });

  const tokenA = jwtFor(aUserId, `ownerisoea-${f.suffix}@test.local`);
  const tokenB = jwtFor(bUserId, `ownerisoeb-${f.suffix}@test.local`);

  // Expire restaurant B only.
  await setSubscriptionEndsAt(bRestaurantId, new Date(Date.now() - 86400000));

  // Restaurant A (active) can still access its menu.
  const resA = await api("GET", "/menu", { auth: tokenA });
  assert.equal(resA.status, 200, "active restaurant A can access menu");

  // Restaurant B (expired) is blocked.
  const resB = await api("GET", "/menu", { auth: tokenB });
  assert.equal(resB.status, 403, "expired restaurant B is blocked");
});

test("super admin operations are not blocked by own expired subscription", async () => {
  const { userId, restaurantId } = await createOwner({
    name: "Super Admin Owner",
    email: `ownersuperadmin-${f.suffix}@test.local`,
    restaurantName: "Super Admin Restaurant",
  });
  const adminToken = adminTokenFor(`adminexp-${f.suffix}`);

  // Give the admin's own restaurant an expired subscription.
  await setSubscriptionEndsAt(restaurantId, new Date(Date.now() - 86400000));

  const res = await api("GET", "/admin/subscriptions", { auth: adminToken });
  assert.equal(
    res.status,
    200,
    "super admin can access admin endpoints despite expired subscription",
  );
});
