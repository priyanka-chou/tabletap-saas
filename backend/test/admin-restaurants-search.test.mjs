import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import "dotenv/config";

/**
 * Regression tests for the super-admin restaurant search / status filter /
 * pagination on GET /api/admin/restaurants.
 *
 * Runs against a *live* backend (http://localhost:3001) and the real
 * Postgres database. Start the backend first:
 *
 *   cd backend && npm run build && node dist/server.js
 *
 * Then:
 *
 *   node --test test/admin-restaurants-search.test.mjs
 *
 * Every test creates isolated rows with a unique suffix and removes them
 * when it finishes, so the suite is safe to re-run. Pre-existing records
 * (including the configured Super Admin's own OWNER account and its
 * restaurant) are never modified.
 *
 * Coverage:
 *  1. GET /api/admin/restaurants returns the paginated envelope
 *     (restaurants, total, page, limit, totalPages) with owner + subscription
 *     details preserved on each row.
 *  2. search matches restaurant name, slug, owner name and owner email.
 *  3. status=Active / status=Suspended filter correctly.
 *  4. page / limit pagination with correct total and totalPages.
 *  5. invalid page / limit / status values are rejected with 400.
 *  6. An ordinary (non-admin) owner gets 403 from admin APIs.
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
  return { userIds: [], restaurantIds: [], subIds: [] };
}

async function cleanup(t) {
  for (const subId of t.subIds) {
    await client
      .query('DELETE FROM subscriptions WHERE id=$1', [subId])
      .catch(() => {});
  }
  for (const restId of t.restaurantIds) {
    await client
      .query('DELETE FROM subscriptions WHERE "restaurantId"=$1', [restId])
      .catch(() => {});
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
}

/**
 * Insert an owner + restaurant directly (bypasses the OTP signup flow).
 * Returns the created ids so the test can track them for cleanup.
 */
async function seedRestaurant({
  tag,
  name,
  slug,
  ownerName,
  ownerEmail,
  status = "Active",
}) {
  const uid = "srchuser" + tag + "_" + suffix();
  const restId = "srchrest" + tag + "_" + suffix();
  const passwordHash = await bcrypt.hash("password123", 10);
  await client.query(
    'INSERT INTO users (id, name, email, password, role, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())',
    [uid, ownerName, ownerEmail, passwordHash, "OWNER"],
  );
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())',
    [restId, uid, name, slug, status],
  );
  return { uid, restId, email: ownerEmail };
}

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

function adminToken() {
  return mintJwt(adminUid, ADMIN_EMAIL, "OWNER");
}

// ── 1. Paginated envelope + owner/subscription details ───────────────────

test("GET /api/admin/restaurants returns the paginated envelope with owner + subscription details", async () => {
  {
    const res = await api("GET", "/admin/restaurants", { auth: adminToken() });
    assert.equal(res.status, 200, "expected 200, got " + res.status);
    assert.equal(res.json.success, true);
    const data = res.json.data;
    assert.ok(Array.isArray(data.restaurants), "data.restaurants must be an array");
    assert.equal(typeof data.total, "number", "total must be a number");
    assert.equal(typeof data.page, "number", "page must be a number");
    assert.equal(typeof data.limit, "number", "limit must be a number");
    assert.equal(typeof data.totalPages, "number", "totalPages must be a number");

    const cnt = await client.query("SELECT COUNT(*)::int AS n FROM restaurants");
    assert.equal(
      data.total,
      cnt.rows[0].n,
      "total should match the number of restaurants in the DB",
    );
    assert.equal(data.page, 1);
    assert.equal(data.totalPages, Math.ceil(data.total / data.limit));

    for (const r of data.restaurants) {
      assert.ok(r.id, "each row must have an id");
      assert.equal(typeof r.ownerName, "string", "row must include ownerName");
      assert.equal(typeof r.ownerEmail, "string", "row must include ownerEmail");
      assert.ok("subscription" in r, "row must include a subscription field");
    }
  }
});

// ── 2. Search by name / slug / owner name / owner email ───────────────────

test("search matches restaurant name", async () => {
  const t = track();
  try {
    const token = "Na" + suffix().toUpperCase();
    const { uid, restId } = await seedRestaurant({
      tag: "name",
      name: token + " Alpha",
      slug: "srch-name-" + suffix(),
      ownerName: "Owner " + suffix(),
      ownerEmail: "name-" + suffix() + "@test.local",
      status: "Active",
    });
    t.userIds.push(uid);
    t.restaurantIds.push(restId);

    const res = await api(
      "GET",
      `/admin/restaurants?search=${encodeURIComponent(token)}`,
      { auth: adminToken() },
    );
    assert.equal(res.status, 200, "search request should succeed");
    const data = res.json.data;
    assert.ok(Array.isArray(data.restaurants));
    const ids = data.restaurants.map((r) => r.id);
    assert.ok(
      ids.includes(restId),
      "searched restaurant (by name) should be returned",
    );
    for (const r of data.restaurants) {
      const haystack = [r.name, r.slug, r.ownerName, r.ownerEmail]
        .join(" ")
        .toLowerCase();
      assert.ok(
        haystack.includes(token.toLowerCase()),
        "every returned row must match the search term",
      );
    }
  } finally {
    await cleanup(t);
  }
});

test("search matches slug", async () => {
  const t = track();
  try {
    const token = "Sl" + suffix();
    const { uid, restId } = await seedRestaurant({
      tag: "slug",
      name: "Slug Test " + suffix(),
      slug: token + "-xyz",
      ownerName: "Owner " + suffix(),
      ownerEmail: "slug-" + suffix() + "@test.local",
      status: "Active",
    });
    t.userIds.push(uid);
    t.restaurantIds.push(restId);

    const res = await api(
      "GET",
      `/admin/restaurants?search=${encodeURIComponent(token)}`,
      { auth: adminToken() },
    );
    assert.equal(res.status, 200);
    const data = res.json.data;
    const ids = data.restaurants.map((r) => r.id);
    assert.ok(ids.includes(restId), "searched restaurant (by slug) should be returned");
  } finally {
    await cleanup(t);
  }
});

test("search matches owner email", async () => {
  const t = track();
  try {
    const email = "ownermatch-" + suffix() + "@test.local";
    const { uid, restId } = await seedRestaurant({
      tag: "owneremail",
      name: "Owner Email Test " + suffix(),
      slug: "srch-owneremail-" + suffix(),
      ownerName: "Owner " + suffix(),
      ownerEmail: email,
      status: "Active",
    });
    t.userIds.push(uid);
    t.restaurantIds.push(restId);

    const res = await api(
      "GET",
      `/admin/restaurants?search=${encodeURIComponent(email)}`,
      { auth: adminToken() },
    );
    assert.equal(res.status, 200);
    const data = res.json.data;
    const ids = data.restaurants.map((r) => r.id);
    assert.ok(ids.includes(restId), "searched restaurant (by owner email) should be returned");
  } finally {
    await cleanup(t);
  }
});

test("search matches owner name", async () => {
  const t = track();
  try {
    const ownerName = "ZqxOwner" + suffix().toUpperCase();
    const { uid, restId } = await seedRestaurant({
      tag: "ownername",
      name: "Owner Name Test " + suffix(),
      slug: "srch-ownername-" + suffix(),
      ownerName,
      ownerEmail: "ownername-" + suffix() + "@test.local",
      status: "Active",
    });
    t.userIds.push(uid);
    t.restaurantIds.push(restId);

    const res = await api(
      "GET",
      `/admin/restaurants?search=${encodeURIComponent(ownerName)}`,
      { auth: adminToken() },
    );
    assert.equal(res.status, 200);
    const data = res.json.data;
    const ids = data.restaurants.map((r) => r.id);
    assert.ok(ids.includes(restId), "searched restaurant (by owner name) should be returned");
  } finally {
    await cleanup(t);
  }
});

// ── 3. Status filters ─────────────────────────────────────────────────────

test("status=Active returns only Active restaurants and the correct total", async () => {
  const t = track();
  try {
    const activeName = "ActiveFilter " + suffix();
    const suspName = "SuspendedFilter " + suffix();
    const active = await seedRestaurant({
      tag: "active",
      name: activeName,
      slug: "srch-active-" + suffix(),
      ownerName: "Owner " + suffix(),
      ownerEmail: "active-" + suffix() + "@test.local",
      status: "Active",
    });
    const susp = await seedRestaurant({
      tag: "susp",
      name: suspName,
      slug: "srch-susp-" + suffix(),
      ownerName: "Owner " + suffix(),
      ownerEmail: "susp-" + suffix() + "@test.local",
      status: "Suspended",
    });
    t.userIds.push(active.uid, susp.uid);
    t.restaurantIds.push(active.restId, susp.restId);

    const res = await api(
      "GET",
      "/admin/restaurants?status=Active&limit=100",
      { auth: adminToken() },
    );
    assert.equal(res.status, 200);
    const data = res.json.data;
    for (const r of data.restaurants) {
      assert.equal(r.status, "Active", "status=Active must not return Suspended rows");
    }
    assert.ok(data.restaurants.some((r) => r.id === active.restId), "Active seeded restaurant should be present");

    const cnt = await client.query(
      "SELECT COUNT(*)::int AS n FROM restaurants WHERE status='Active'",
    );
    assert.equal(data.total, cnt.rows[0].n, "total should match the Active count");
  } finally {
    await cleanup(t);
  }
});

test("status=Suspended returns only Suspended restaurants and the correct total", async () => {
  const t = track();
  try {
    const susp = await seedRestaurant({
      tag: "susponly",
      name: "SuspendedOnly " + suffix(),
      slug: "srch-susponly-" + suffix(),
      ownerName: "Owner " + suffix(),
      ownerEmail: "susponly-" + suffix() + "@test.local",
      status: "Suspended",
    });
    t.userIds.push(susp.uid);
    t.restaurantIds.push(susp.restId);

    const res = await api(
      "GET",
      "/admin/restaurants?status=Suspended&limit=100",
      { auth: adminToken() },
    );
    assert.equal(res.status, 200);
    const data = res.json.data;
    for (const r of data.restaurants) {
      assert.equal(r.status, "Suspended", "status=Suspended must not return Active rows");
    }
    assert.ok(data.restaurants.some((r) => r.id === susp.restId), "Suspended seeded restaurant should be present");

    const cnt = await client.query(
      "SELECT COUNT(*)::int AS n FROM restaurants WHERE status='Suspended'",
    );
    assert.equal(data.total, cnt.rows[0].n, "total should match the Suspended count");
  } finally {
    await cleanup(t);
  }
});

// ── 4. Pagination ──────────────────────────────────────────────────────────

test("pagination returns the correct slice, total and totalPages", async () => {
  const t = track();
  try {
    const token = "Pg" + suffix();
    const seeded = [];
    for (let i = 0; i < 3; i++) {
      const r = await seedRestaurant({
        tag: "page" + i,
        name: token + " Rest " + i,
        slug: "srch-page-" + suffix(),
        ownerName: "Owner " + suffix(),
        ownerEmail: "page-" + suffix() + "@test.local",
        status: "Active",
      });
      t.userIds.push(r.uid);
      t.restaurantIds.push(r.restId);
      seeded.push(r.restId);
    }

    // limit=2, page=1 → first 2 rows, total 3, totalPages 2.
    const p1 = await api(
      "GET",
      `/admin/restaurants?search=${encodeURIComponent(token)}&limit=2&page=1`,
      { auth: adminToken() },
    );
    assert.equal(p1.status, 200);
    assert.equal(p1.json.data.restaurants.length, 2, "page 1 should return 2 rows");
    assert.equal(p1.json.data.total, 3, "total should be 3");
    assert.equal(p1.json.data.totalPages, 2, "totalPages should be ceil(3/2)");
    assert.equal(p1.json.data.page, 1);
    assert.equal(p1.json.data.limit, 2);
    const p1Ids = p1.json.data.restaurants.map((r) => r.id);
    assert.equal(new Set(p1Ids).size, 2, "page rows must be distinct");

    // page=2, limit=2 → the remaining 1 row.
    const p2 = await api(
      "GET",
      `/admin/restaurants?search=${encodeURIComponent(token)}&limit=2&page=2`,
      { auth: adminToken() },
    );
    assert.equal(p2.status, 200);
    assert.equal(p2.json.data.restaurants.length, 1, "page 2 should return 1 row");
    assert.equal(p2.json.data.total, 3);
    assert.equal(p2.json.data.totalPages, 2);

    // The union of the two pages covers every matched restaurant.
    const allIds = [...p1Ids, ...p2.json.data.restaurants.map((r) => r.id)];
    assert.deepEqual(
      allIds.sort(),
      [...seeded].sort(),
      "pages must partition the matched restaurants",
    );
  } finally {
    await cleanup(t);
  }
});

// ── 5. Invalid query params ───────────────────────────────────────────────

test("invalid page / limit / status values are rejected with 400", async () => {
  const badQueries = [
    "page=0",
    "page=-1",
    "page=abc",
    "page=1.5",
    "limit=0",
    "limit=-5",
    "limit=101",
    "limit=abc",
    "status=Bogus",
    "status=active",
  ];
  for (const q of badQueries) {
    const res = await api(
      "GET",
      `/admin/restaurants?${q}`,
      { auth: adminToken() },
    );
    assert.equal(
      res.status,
      400,
      `"${q}" should be rejected with 400, got ${res.status}`,
    );
  }
});

// ── 6. Authorization ──────────────────────────────────────────────────────

test("an ordinary owner receives 403 from admin APIs", async () => {
  const t = track();
  try {
    const { uid, restId, email } = await seedRestaurant({
      tag: "ordinary",
      name: "Ordinary " + suffix(),
      slug: "srch-ordinary-" + suffix(),
      ownerName: "Ordinary Owner " + suffix(),
      ownerEmail: "ordinary-" + suffix() + "@test.local",
      status: "Active",
    });
    t.userIds.push(uid);
    t.restaurantIds.push(restId);

    const tok = mintJwt(uid, email, "OWNER");
    const res = await api("GET", "/admin/restaurants", { auth: tok });
    assert.equal(res.status, 403, "ordinary owner /admin/restaurants should be 403");

    const res2 = await api("GET", "/admin/subscriptions", { auth: tok });
    assert.equal(res2.status, 403, "ordinary owner /api/admin/subscriptions should be 403");

    // Unauthenticated callers get 401.
    const res3 = await api("GET", "/admin/restaurants");
    assert.equal(res3.status, 401, "unauthenticated call should be 401");
  } finally {
    await cleanup(t);
  }
});

// ── 7. Owner + subscription details preserved per row ────────────────────

test("rows keep owner details and subscription (with plan)", async () => {
  const t = track();
  try {
    const unique = "Det" + suffix();
    const ownerName = "Detail Owner " + suffix();
    const ownerEmail = "details-" + suffix() + "@test.local";
    const { uid, restId } = await seedRestaurant({
      tag: "details",
      name: unique + " Restaurant",
      slug: "srch-details-" + suffix(),
      ownerName,
      ownerEmail,
      status: "Active",
    });
    t.userIds.push(uid);
    t.restaurantIds.push(restId);

    // Give the restaurant an ACTIVE subscription on an existing plan.
    const plan = await client.query(
      'SELECT id, name FROM plans LIMIT 1',
    );
    assert.ok(plan.rows.length > 0, "plans must be seeded");
    const subId = "srchsub" + suffix();
    t.subIds.push(subId);
    await client.query(
      'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt", "createdAt") VALUES ($1,$2,$3,$4, now(), null, now())',
      [subId, restId, plan.rows[0].id, "ACTIVE"],
    );

    const res = await api(
      "GET",
      `/admin/restaurants?search=${encodeURIComponent(unique)}`,
      { auth: adminToken() },
    );
    assert.equal(res.status, 200);
    const data = res.json.data;
    const row = data.restaurants.find((r) => r.id === restId);
    assert.ok(row, "searched restaurant should be present");
    assert.equal(row.ownerName, ownerName);
    assert.equal(row.ownerEmail, ownerEmail);
    assert.ok(row.subscription, "subscription should be present");
    assert.equal(row.subscription.status, "ACTIVE");
    assert.equal(row.subscription.plan.name, plan.rows[0].name);
  } finally {
    await cleanup(t);
  }
});
