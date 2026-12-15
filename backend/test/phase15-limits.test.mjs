import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 15 — live plan-limit enforcement (isolated stack :3101 +
 * tabletap_test_audit; server must run with Brevo disabled — no email
 * is sent by these flows anyway):
 *   - FREE_TRIAL 5 tables / 20 menu items, BASIC 10 / 100, PRO unlimited
 *   - At-limit creation → 403 with code PLAN_LIMIT_REACHED; below → 201
 *   - Null subscription row → unlimited (mirrors authenticate)
 *   - Super-admin (ADMIN_EMAIL owner) exempt
 *   - Downgrade keeps existing records; deletion re-enables creation
 *   - Concurrent creates at the limit cannot exceed it (advisory lock)
 *   - Expired subscriptions stay blocked (authenticate gate)
 *   - Admin approval raises the effective limit; tenant isolation holds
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
  if (!ADMIN_EMAIL) throw new Error("ADMIN_EMAIL must be set in backend/.env for Phase 15 tests.");
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const fx = { planIds: {}, rests: [], createdTableIds: [], operatorOriginalSub: null, operatorRestId: null };
let tableSeq = 500;

async function api(method, p, { body, auth, form } = {}) {
  const headers = {};
  if (auth) headers.Authorization = `Bearer ${auth}`;
  let payload;
  if (form) {
    payload = form;
  } else {
    headers["Content-Type"] = "application/json";
    payload = body === undefined ? undefined : JSON.stringify(body);
  }
  const res = await fetch(API + p, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

const future = (d) => new Date(Date.now() + d * 864e5);
const mint = (claims) => jwt.sign(claims, SECRET, { expiresIn: "10m" });

async function seedOwnerRest(key, planKey, { subStatus = "ACTIVE", endsAt = future(14), withSub = true } = {}) {
  const userId = `p15user${key}_${suffix}`;
  const email = `p15${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now())",
    [userId, `P15 ${key}`, email],
  );
  const restId = `p15rest${key}_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,\'Active\', now())',
    [restId, userId, `P15 ${key}`, `p15-${key.toLowerCase()}-${suffix}`],
  );
  if (withSub) {
    await client.query(
      'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,$4, now(), $5)',
      [`p15sub${key}_${suffix}`, restId, fx.planIds[planKey], subStatus, endsAt],
    );
  }
  const token = mint({ id: userId, name: `P15 ${key}`, email, role: "OWNER" });
  const rec = { userId, email, restId, token };
  fx.rests.push(rec);
  return rec;
}

async function seedTables(restId, n) {
  const ids = [];
  for (let i = 0; i < n; i++) {
    tableSeq += 1;
    const id = `p15tbl${tableSeq}_${suffix}`;
    await client.query(
      'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,$3,4,$4,true,\'Available\', now())',
      [id, restId, tableSeq, `p15qr${tableSeq}_${suffix}`],
    );
    ids.push(id);
  }
  return ids;
}

async function seedMenuItems(restId, n) {
  for (let i = 0; i < n; i++) {
    await client.query(
      'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,$3,\'Main Course\',100,true, now())',
      [`p15item${i}_${suffix}_${randomBytes(3).toString("hex")}`, restId, `P15 Dish ${i}`],
    );
  }
}

async function countTables(restId) {
  return (await client.query('SELECT count(*)::int n FROM tables WHERE "restaurantId" = $1', [restId])).rows[0].n;
}

function createTableReq(rest, number) {
  return api("POST", "/tables", { auth: rest.token, body: { number, capacity: 4 } });
}

function createMenuReq(rest, name) {
  const fd = new FormData();
  fd.append("name", name ?? `P15 New Dish ${randomBytes(2).toString("hex")}`);
  fd.append("category", "Main Course");
  fd.append("price", "120");
  return api("POST", "/menu", { auth: rest.token, form: fd });
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set");
  for (const key of ["FREE_TRIAL", "BASIC", "PRO"]) {
    const plan = await client.query(
      'SELECT id, "maxTables", "maxMenuItems" FROM plans WHERE key = $1',
      [key],
    );
    assert.equal(plan.rows.length, 1, `${key} plan must exist`);
    fx.planIds[key] = plan.rows[0].id;
  }
  // Approved Phase 15 configuration must be present in the test DB.
  const trial = await client.query('SELECT "maxTables", "maxMenuItems" FROM plans WHERE key = \'FREE_TRIAL\'');
  assert.equal(trial.rows[0].maxTables, 5);
  assert.equal(trial.rows[0].maxMenuItems, 20);
});

test.after(async () => {
  try {
    for (const rest of fx.rests) {
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM plan_change_requests WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [rest.restId]).catch(() => {});
      await client.query("DELETE FROM users WHERE id = $1", [rest.userId]).catch(() => {});
    }
    // Operator-restaurant fixtures: remove only rows this suite created,
    // then restore its original subscription exactly.
    if (fx.operatorRestId) {
      for (const id of fx.createdTableIds) {
        await client.query('DELETE FROM tables WHERE id = $1', [id]).catch(() => {});
      }
      if (fx.operatorOriginalSub) {
        const o = fx.operatorOriginalSub;
        await client.query(
          'UPDATE subscriptions SET "planId" = $2, status = $3, "startsAt" = $4, "endsAt" = $5 WHERE "restaurantId" = $1',
          [fx.operatorRestId, o.planId, o.status, o.startsAt, o.endsAt],
        ).catch(() => {});
      }
    }
  } finally {
    await client.end();
  }
});

test("FREE_TRIAL tables: 5th succeeds, 6th is 403 PLAN_LIMIT_REACHED; other tenant unaffected", async () => {
  const trial = await seedOwnerRest("TRIALT", "FREE_TRIAL", { subStatus: "TRIALING" });
  const other = await seedOwnerRest("OTHER", "FREE_TRIAL", { subStatus: "TRIALING" });
  await seedTables(trial.restId, 4);

  const fifth = await createTableReq(trial, 901);
  assert.equal(fifth.status, 201, fifth.text.slice(0, 200));

  const sixth = await createTableReq(trial, 902);
  assert.equal(sixth.status, 403);
  assert.equal(sixth.json?.code, "PLAN_LIMIT_REACHED");
  assert.match(sixth.json?.message ?? "", /up to 5 tables/);
  assert.equal(await countTables(trial.restId), 5);

  const otherCreate = await createTableReq(other, 901);
  assert.equal(otherCreate.status, 201, "tenant isolation: other restaurant unaffected");
});

test("FREE_TRIAL menu: at 20 items creation is rejected", async () => {
  const trial = await seedOwnerRest("TRIALM", "FREE_TRIAL", { subStatus: "TRIALING" });
  await seedMenuItems(trial.restId, 20);
  const res = await createMenuReq(trial);
  assert.equal(res.status, 403);
  assert.equal(res.json?.code, "PLAN_LIMIT_REACHED");
  assert.match(res.json?.message ?? "", /up to 20 menu items/);
});

test("BASIC limits: 10 tables and 100 menu items enforced", async () => {
  const basic = await seedOwnerRest("BASIC1", "BASIC");
  await seedTables(basic.restId, 10);
  const t = await createTableReq(basic, 910);
  assert.equal(t.status, 403);
  assert.equal(t.json?.code, "PLAN_LIMIT_REACHED");
  assert.match(t.json?.message ?? "", /up to 10 tables/);

  await seedMenuItems(basic.restId, 100);
  const m = await createMenuReq(basic);
  assert.equal(m.status, 403);
  assert.equal(m.json?.code, "PLAN_LIMIT_REACHED");
  assert.match(m.json?.message ?? "", /up to 100 menu items/);
});

test("PRO unlimited: creation succeeds well beyond BASIC/TRIAL numbers", async () => {
  const pro = await seedOwnerRest("PRO1", "PRO");
  await seedTables(pro.restId, 12);
  await seedMenuItems(pro.restId, 30);
  const t = await createTableReq(pro, 920);
  assert.equal(t.status, 201, t.text.slice(0, 200));
  const m = await createMenuReq(pro);
  assert.equal(m.status, 201, m.text.slice(0, 200));
});

test("no subscription row: unlimited (consistent with authenticate)", async () => {
  const nosub = await seedOwnerRest("NOSUB", null, { withSub: false });
  await seedTables(nosub.restId, 7);
  const res = await createTableReq(nosub, 930);
  assert.equal(res.status, 201, res.text.slice(0, 200));
});

test("concurrency: parallel creates at the limit cannot exceed it", async () => {
  const trial = await seedOwnerRest("CONC", "FREE_TRIAL", { subStatus: "TRIALING" });
  await seedTables(trial.restId, 4);
  const results = await Promise.all(
    [941, 942, 943, 944, 945].map((n) => createTableReq(trial, n)),
  );
  assert.equal(results.filter((r) => r.status === 201).length, 1, JSON.stringify(results.map((r) => r.status)));
  assert.equal(results.filter((r) => r.status === 403 && r.json?.code === "PLAN_LIMIT_REACHED").length, 4);
  assert.equal(await countTables(trial.restId), 5);
});

test("downgrade: existing records preserved; deletion re-enables creation", async () => {
  const rest = await seedOwnerRest("DOWN", "PRO");
  await seedTables(rest.restId, 6);
  // Downgrade PRO → FREE_TRIAL (limit 5 tables) with 6 existing tables.
  await client.query('UPDATE subscriptions SET "planId" = $2 WHERE "restaurantId" = $1', [rest.restId, fx.planIds.FREE_TRIAL]);
  assert.equal(await countTables(rest.restId), 6, "downgrade must not delete existing records");

  const blocked = await createTableReq(rest, 950);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json?.code, "PLAN_LIMIT_REACHED");

  const ids = (await client.query('SELECT id FROM tables WHERE "restaurantId" = $1 ORDER BY number DESC LIMIT 2', [rest.restId])).rows.map((r) => r.id);
  for (const id of ids) {
    const del = await api("DELETE", `/tables/${id}`, { auth: rest.token });
    assert.equal(del.status, 200, del.text.slice(0, 200));
  }
  assert.equal(await countTables(rest.restId), 4);
  const after = await createTableReq(rest, 951);
  assert.equal(after.status, 201, "creation resumes below the limit");
});

test("expired subscription: creation stays blocked by the expiry gate (403, not a limit bypass)", async () => {
  const expired = await seedOwnerRest("EXP", "BASIC", { subStatus: "ACTIVE", endsAt: new Date(Date.now() - 864e5) });
  const res = await createTableReq(expired, 960);
  assert.equal(res.status, 403);
  assert.equal(await countTables(expired.restId), 0);
});

test("super-admin exemption: ADMIN_EMAIL owner's restaurant bypasses limits", async () => {
  const opUser = await client.query("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [ADMIN_EMAIL]);
  assert.equal(opUser.rows.length, 1, "operator user must exist in test DB");
  const opUserId = opUser.rows[0].id;
  const opRest = await client.query('SELECT id FROM restaurants WHERE "ownerId" = $1', [opUserId]);
  assert.equal(opRest.rows.length, 1, "operator restaurant must exist in test DB");
  fx.operatorRestId = opRest.rows[0].id;

  const origSub = await client.query(
    'SELECT "planId", status, "startsAt", "endsAt" FROM subscriptions WHERE "restaurantId" = $1',
    [fx.operatorRestId],
  );
  fx.operatorOriginalSub = origSub.rows[0] ?? null;
  // Force the operator restaurant onto FREE_TRIAL with 6 tables (> limit 5).
  await client.query(
    'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,\'ACTIVE\', now(), $4) ON CONFLICT ("restaurantId") DO UPDATE SET "planId" = EXCLUDED."planId", status = \'ACTIVE\', "endsAt" = EXCLUDED."endsAt"',
    [`p15opsub_${suffix}`, fx.operatorRestId, fx.planIds.FREE_TRIAL, future(14)],
  );
  const seeded = await seedTables(fx.operatorRestId, 6);

  const adminToken = mint({ id: opUserId, name: "Operator", email: ADMIN_EMAIL, role: "OWNER" });
  const res = await api("POST", "/tables", { auth: adminToken, body: { number: 970, capacity: 4 } });
  assert.equal(res.status, 201, `super-admin exempt creation: ${res.status} ${res.text.slice(0, 200)}`);
  fx.createdTableIds = [...seeded, res.json.data.id];
});

test("admin approval raises the effective limit (approval regression)", async () => {
  const rest = await seedOwnerRest("APPR", "FREE_TRIAL", { subStatus: "TRIALING" });
  await seedTables(rest.restId, 5);
  const atLimit = await createTableReq(rest, 980);
  assert.equal(atLimit.status, 403);

  const opUser = await client.query("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [ADMIN_EMAIL]);
  const adminToken = mint({ id: opUser.rows[0].id, name: "Operator", email: ADMIN_EMAIL, role: "OWNER" });
  const reqId = `p15req_${suffix}`;
  await client.query(
    'INSERT INTO plan_change_requests (id, "restaurantId", "planId", status, "updatedAt") VALUES ($1,$2,$3,\'PENDING\', now())',
    [reqId, rest.restId, fx.planIds.BASIC],
  );
  const approve = await api("POST", `/admin/plan-change-requests/${reqId}/approve`, {
    auth: adminToken,
    body: { adminNote: "verified offline" },
  });
  assert.equal(approve.status, 200, approve.text.slice(0, 200));

  const after = await createTableReq(rest, 981);
  assert.equal(after.status, 201, "BASIC limit (10) applies after approval");
});
