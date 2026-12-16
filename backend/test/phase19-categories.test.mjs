import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 19 — live dynamic-category integration tests (isolated stack:
 * backend :3101 Brevo-disabled, database tabletap_test_audit):
 *   - CRUD + case-insensitive duplicates, rename preserving items
 *   - reorder persistence + validation
 *   - delete blocked CATEGORY_IN_USE vs reassignment flow
 *   - deactivation hides category+items publicly; owner list keeps it
 *   - menu-item categoryId resolution (id, legacy name, foreign → 404,
 *     inactive → 400), legacy null-categoryId item stays visible
 *   - RBAC: waiter read-only, manager manages, owner full
 *   - plan-limit interplay (trial 20 items) still enforced for staff
 *   - migration backfill: pre-existing rows carry categoryIds
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const SECRET = process.env.JWT_SECRET;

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
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const fx = { rests: [], planIds: {} };
let seq = 300;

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

async function seedRest(key) {
  const userId = `p19user${key}_${suffix}`;
  const email = `p19${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,$4,'OWNER', now())",
    [userId, `P19 ${key}`, email, await bcrypt.hash("ownerpass123", 10)],
  );
  const restId = `p19rest${key}_${suffix}`;
  const slug = `p19-${key.toLowerCase()}-${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,\'Active\', now())',
    [restId, userId, `P19 ${key}`, slug],
  );
  await client.query(
    'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,\'TRIALING\', now(), $4)',
    [`p19sub${key}_${suffix}`, restId, fx.planIds.FREE_TRIAL, new Date(Date.now() + 14 * 864e5)],
  );
  const login = await api("POST", "/auth/login", { body: { email, password: "ownerpass123" } });
  assert.equal(login.status, 200, login.text.slice(0, 200));
  const rec = { key, userId, email, restId, slug, ownerToken: login.json.data.token };
  fx.rests.push(rec);
  return rec;
}

async function seedStaffToken(rest, key, role) {
  seq += 1;
  const email = `p19${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    'INSERT INTO staff (id, "restaurantId", name, email, role, status, "passwordHash", "tokenVersion", "updatedAt") VALUES ($1,$2,$3,$4,$5,\'Active\',$6,1, now())',
    [`p19staff${key}_${suffix}`, rest.restId, `P19 ${key}`, email, role, await bcrypt.hash("staffpass123", 10)],
  );
  const login = await api("POST", "/auth/staff/login", {
    body: { restaurantSlug: rest.slug, email, password: "staffpass123" },
  });
  assert.equal(login.status, 200, login.text.slice(0, 200));
  return login.json.data.token;
}

function menuBody(extra) {
  return { name: `P19 Dish ${randomBytes(2).toString("hex")}`, description: "", price: 100, available: true, ...extra };
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set");
  for (const key of ["FREE_TRIAL", "BASIC", "PRO"]) {
    const plan = await client.query("SELECT id FROM plans WHERE key = $1", [key]);
    assert.equal(plan.rows.length, 1);
    fx.planIds[key] = plan.rows[0].id;
  }
  const col = await client.query(
    "SELECT count(*)::int n FROM information_schema.columns WHERE table_name='menu_categories'",
  );
  assert.ok(col.rows[0].n >= 5, "menu_categories migration must be applied to the TEST database");

  fx.r1 = await seedRest("R1");
  fx.managerToken = await seedStaffToken(fx.r1, "MGR", "Manager");
  fx.waiterToken = await seedStaffToken(fx.r1, "WAI", "Waiter");
  fx.r2 = await seedRest("R2");
});

test.after(async () => {
  try {
    for (const rest of fx.rests) {
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM staff WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM menu_categories WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [rest.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [rest.restId]).catch(() => {});
      await client.query("DELETE FROM users WHERE id = $1", [rest.userId]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

test("backfill: pre-existing legacy rows carry categoryIds after migration", async () => {
  const rows = await client.query(
    'SELECT count(*)::int total, count("categoryId")::int assigned FROM menu_items WHERE "restaurantId" IN (SELECT id FROM restaurants WHERE id LIKE \'cmx%\')',
  );
  assert.ok(rows.rows[0].total > 0, "expected pre-existing legacy items in test DB");
  assert.equal(rows.rows[0].assigned, rows.rows[0].total, "every legacy item backfilled");
});

test("CRUD: create, case-insensitive duplicate 409, list ordering + counts", async () => {
  const bev = await api("POST", "/menu/categories", { auth: fx.r1.ownerToken, body: { name: "Beverages" } });
  assert.equal(bev.status, 201, bev.text.slice(0, 200));
  fx.bevId = bev.json.data.id;
  assert.equal(bev.json.data.itemCount, 0);

  const dup = await api("POST", "/menu/categories", { auth: fx.r1.ownerToken, body: { name: "beverages" } });
  assert.equal(dup.status, 409);

  const des = await api("POST", "/menu/categories", { auth: fx.managerToken, body: { name: "Desserts" } });
  assert.equal(des.status, 201, "manager may create categories");
  fx.desId = des.json.data.id;
  assert.ok(des.json.data.sortOrder > bev.json.data.sortOrder, "new categories append at the end");

  const list = await api("GET", "/menu/categories", { auth: fx.waiterToken });
  assert.equal(list.status, 200, "waiter may view categories");
  assert.deepEqual(list.json.data.map((c) => c.name), ["Beverages", "Desserts"]);
});

test("menu items: categoryId resolves + legacy string syncs; legacy name resolves; foreign id 404", async () => {
  const byId = await api("POST", "/menu", {
    auth: fx.r1.ownerToken,
    body: menuBody({ categoryId: fx.bevId }),
  });
  assert.equal(byId.status, 201, byId.text.slice(0, 300));
  assert.equal(byId.json.data.categoryId, fx.bevId);
  assert.equal(byId.json.data.category, "Beverages");
  fx.bevItemId = byId.json.data.id;

  const byName = await api("POST", "/menu", {
    auth: fx.managerToken,
    body: menuBody({ category: "desserts" }),
  });
  assert.equal(byName.status, 201, byName.text.slice(0, 300));
  assert.equal(byName.json.data.categoryId, fx.desId);
  assert.equal(byName.json.data.category, "Desserts", "legacy name resolves case-insensitively + syncs canonical name");

  const foreignCat = await api("POST", "/menu/categories", { auth: fx.r2.ownerToken, body: { name: "ForeignCat" } });
  assert.equal(foreignCat.status, 201);
  fx.foreignCatId = foreignCat.json.data.id;
  const foreign = await api("POST", "/menu", {
    auth: fx.r1.ownerToken,
    body: menuBody({ categoryId: fx.foreignCatId }),
  });
  assert.equal(foreign.status, 404);

  // Unknown legacy NAME on a restaurant that already has categories → 400
  // (strict; only zero-category restaurants get lazy default seeding).
  const unknownName = await api("POST", "/menu", {
    auth: fx.r1.ownerToken,
    body: menuBody({ category: "No Such Category" }),
  });
  assert.equal(unknownName.status, 400);
});

test("rename preserves item relationships and syncs legacy names", async () => {
  const renamed = await api("PATCH", `/menu/categories/${fx.bevId}`, {
    auth: fx.r1.ownerToken,
    body: { name: "Drinks" },
  });
  assert.equal(renamed.status, 200, renamed.text.slice(0, 200));
  const items = await api("GET", "/menu", { auth: fx.r1.ownerToken });
  const item = items.json.data.find((i) => i.categoryId === fx.bevId);
  assert.ok(item, "item still linked by categoryId after rename");
  assert.equal(item.category, "Drinks");
});

test("reorder persists and validates the complete id set", async () => {
  const list1 = await api("GET", "/menu/categories", { auth: fx.r1.ownerToken });
  const ids = list1.json.data.map((c) => c.id);
  const reversed = [...ids].reverse();
  const res = await api("POST", "/menu/categories/reorder", {
    auth: fx.managerToken,
    body: { order: reversed },
  });
  assert.equal(res.status, 200, res.text.slice(0, 200));
  const list2 = await api("GET", "/menu/categories", { auth: fx.r1.ownerToken });
  assert.deepEqual(list2.json.data.map((c) => c.id), reversed);

  const incomplete = await api("POST", "/menu/categories/reorder", {
    auth: fx.r1.ownerToken,
    body: { order: [reversed[0]] },
  });
  assert.equal(incomplete.status, 400);
  const withForeign = await api("POST", "/menu/categories/reorder", {
    auth: fx.r1.ownerToken,
    body: { order: [...reversed.slice(1), fx.foreignCatId] },
  });
  assert.equal(withForeign.status, 400);
});

test("deactivation hides category + items publicly; assignment to inactive rejected", async () => {
  const deact = await api("PATCH", `/menu/categories/${fx.desId}`, {
    auth: fx.r1.ownerToken,
    body: { active: false },
  });
  assert.equal(deact.status, 200);

  const intoInactive = await api("POST", "/menu", {
    auth: fx.r1.ownerToken,
    body: menuBody({ categoryId: fx.desId }),
  });
  assert.equal(intoInactive.status, 400);

  const pub = await api("GET", `/public/menu/${fx.r1.slug}`);
  assert.equal(pub.status, 200);
  assert.ok(!pub.json.data.categories.some((c) => c.id === fx.desId), "inactive category hidden publicly");
  assert.ok(!pub.json.data.items.some((i) => i.categoryId === fx.desId), "its items hidden publicly");

  const ownerList = await api("GET", "/menu/categories", { auth: fx.r1.ownerToken });
  const found = ownerList.json.data.find((c) => c.id === fx.desId);
  assert.ok(found, "owner list still shows inactive category");
  assert.equal(found.active, false);
  assert.ok(found.itemCount >= 1);
});

test("delete: in-use 409 without target; reassignment moves items then deletes", async () => {
  // fx.bevId is "Drinks" after rename, with one item.
  const blocked = await api("DELETE", `/menu/categories/${fx.bevId}`, { auth: fx.r1.ownerToken, body: {} });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json?.code, "CATEGORY_IN_USE");

  const selfTarget = await api("DELETE", `/menu/categories/${fx.bevId}`, {
    auth: fx.r1.ownerToken,
    body: { reassignToCategoryId: fx.bevId },
  });
  assert.equal(selfTarget.status, 400);

  // Reactivate Desserts as the reassignment target.
  assert.equal((await api("PATCH", `/menu/categories/${fx.desId}`, { auth: fx.r1.ownerToken, body: { active: true } })).status, 200);
  const moved = await api("DELETE", `/menu/categories/${fx.bevId}`, {
    auth: fx.r1.ownerToken,
    body: { reassignToCategoryId: fx.desId },
  });
  assert.equal(moved.status, 200, moved.text.slice(0, 200));

  const items = await api("GET", "/menu", { auth: fx.r1.ownerToken });
  const movedItem = items.json.data.find((i) => i.id === fx.bevItemId);
  assert.equal(movedItem.categoryId, fx.desId);
  assert.equal(movedItem.category, "Desserts", "legacy string synced to target name");

  const list = await api("GET", "/menu/categories", { auth: fx.r1.ownerToken });
  assert.ok(!list.json.data.some((c) => c.id === fx.bevId));
});

test("RBAC: waiter writes denied, manager writes allowed, cross-tenant patch 404", async () => {
  assert.equal(
    (await api("POST", "/menu/categories", { auth: fx.waiterToken, body: { name: "Nope" } })).status,
    403,
  );
  assert.equal(
    (await api("PATCH", `/menu/categories/${fx.desId}`, { auth: fx.waiterToken, body: { sortOrder: 9 } })).status,
    403,
  );
  const mgrCreate = await api("POST", "/menu/categories", { auth: fx.managerToken, body: { name: "Specials" } });
  assert.equal(mgrCreate.status, 201);
  const crossPatch = await api("PATCH", `/menu/categories/${fx.foreignCatId}`, {
    auth: fx.r1.ownerToken,
    body: { name: "Hijack" },
  });
  assert.equal(crossPatch.status, 404);
});

test("legacy null-categoryId item remains visible publicly", async () => {
  await client.query(
    'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "createdAt", "updatedAt") VALUES ($1,$2,\'Legacy Special\',\'LegacySpecial\',150,true, now(), now())',
    [`p19legacy_${suffix}`, fx.r1.restId],
  );
  fx.legacyItemId = `p19legacy_${suffix}`;
  const pub = await api("GET", `/public/menu/${fx.r1.slug}`);
  assert.equal(pub.status, 200);
  assert.ok(
    pub.json.data.items.some((i) => i.id === fx.legacyItemId),
    "unbackfilled legacy item stays visible (transition fallback)",
  );
});

test("plan limits still bind item creation under staff tokens", async () => {
  const r3 = await seedRest("R3");
  const mgr3 = await seedStaffToken(r3, "MGR3", "Manager");
  const cat = await api("POST", "/menu/categories", { auth: r3.ownerToken, body: { name: "Mains" } });
  assert.equal(cat.status, 201);
  for (let i = 0; i < 20; i++) {
    await client.query(
      'INSERT INTO menu_items (id, "restaurantId", name, category, "categoryId", price, available, "updatedAt") VALUES ($1,$2,$3,\'Mains\',$4,100,true, now())',
      [`p19lim${i}_${suffix}`, r3.restId, `Limit Dish ${i}`, cat.json.data.id],
    );
  }
  const res = await api("POST", "/menu", {
    auth: mgr3,
    body: menuBody({ categoryId: cat.json.data.id }),
  });
  assert.equal(res.status, 403);
  assert.equal(res.json?.code, "PLAN_LIMIT_REACHED");
});
