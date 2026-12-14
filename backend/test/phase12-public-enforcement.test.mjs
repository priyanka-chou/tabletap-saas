import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import path from "node:path";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 12 — live public-surface enforcement (isolated test stack):
 *   1. Suspended / expired-status / past-endsAt / cancelled restaurants
 *      cannot be browsed via the public menu and cannot accept public
 *      customer orders (403, and no order row is created).
 *   2. Active, trialing, and no-subscription-row restaurants keep working
 *      (200 menu / 201 order), mirroring `authenticate` semantics.
 *   3. CORS: configured origin is echoed, unconfigured origin gets no
 *      Access-Control-Allow-Origin; security headers are present and
 *      X-Powered-By is gone.
 *   4. Uploads: a real PNG is accepted and served; spoofed .html/.svg,
 *      .txt, and renamed-HTML-as-.png uploads are rejected (400).
 *
 * Safety guard (repo-standard): refuses to run unless DATABASE_URL is
 * tabletap_test_audit and the API is the isolated :3101 backend. All
 * fixtures are p12-prefixed and removed in test.after. No email or
 * external requests are made.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const ORIGIN_BASE = API.replace(/\/api\/?$/, "");
const SECRET = process.env.JWT_SECRET;
const ALLOWED_ORIGIN =
  (process.env.CORS_ORIGIN ?? "").split(",")[0].trim() || "http://localhost:5173";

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
const fx = {};
let seq = 0;

async function api(method, p, { body, headers = {} } = {}) {
  const res = await fetch(API + p, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function seedOwner(key, { restStatus = "Active", sub } = {}) {
  const userId = `p12user${key}_${suffix}`;
  const email = `p12${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,'x','OWNER', now())",
    [userId, `P12 ${key}`, email],
  );
  const restId = `p12rest${key}_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())',
    [restId, userId, `P12 ${key} ${suffix}`, `p12-${key.toLowerCase()}-${suffix}`, restStatus],
  );
  if (sub) {
    await client.query(
      'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,$4,$5,$6)',
      [`p12sub${key}_${suffix}`, restId, fx.planId, sub.status, new Date(Date.now() - 864e5), sub.endsAt],
    );
  }
  const itemId = `p12item${key}_${suffix}`;
  await client.query(
    'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,$3,\'Food\',100,true, now())',
    [itemId, restId, `P12 Dish ${key}`],
  );
  const token = jwt.sign({ id: userId, name: `P12 ${key}`, email, role: "OWNER" }, SECRET, { expiresIn: "10m" });
  return { userId, email, restId, itemId, token, slug: `p12-${key.toLowerCase()}-${suffix}` };
}

async function freshTable(rest) {
  seq += 1;
  const id = `p12tbl${seq}_${suffix}`;
  const qrToken = `p12qr${seq}_${suffix}_${randomBytes(4).toString("hex")}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,$3,4,$4,true,\'Available\', now())',
    [id, rest.restId, 90 + seq, qrToken],
  );
  return { id, qrToken };
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set");

  const plan = await client.query("SELECT id FROM plans WHERE key = 'FREE_TRIAL'");
  assert.equal(plan.rows.length, 1, "FREE_TRIAL plan must exist");
  fx.planId = plan.rows[0].id;

  const future = new Date(Date.now() + 14 * 864e5);
  const past = new Date(Date.now() - 864e5);
  fx.ACTIVE = await seedOwner("ACTIVE", { sub: { status: "ACTIVE", endsAt: future } });
  fx.TRIAL = await seedOwner("TRIAL", { sub: { status: "TRIALING", endsAt: future } });
  fx.NOSUB = await seedOwner("NOSUB", {});
  fx.SUSP = await seedOwner("SUSP", { restStatus: "Suspended", sub: { status: "TRIALING", endsAt: future } });
  fx.EXP = await seedOwner("EXP", { sub: { status: "EXPIRED", endsAt: future } });
  fx.PAST = await seedOwner("PAST", { sub: { status: "ACTIVE", endsAt: past } });
  fx.CANC = await seedOwner("CANC", { sub: { status: "CANCELLED", endsAt: future } });
});

test.after(async () => {
  try {
    for (const o of Object.values(fx)) {
      if (!o?.restId) continue;
      await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [o.restId]).catch(() => {});
      await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [o.restId]).catch(() => {});
      await client.query('DELETE FROM restaurants WHERE id = $1', [o.restId]).catch(() => {});
      await client.query("DELETE FROM users WHERE id = $1", [o.userId]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

test("menu: active (QR + slug), trial, and no-subscription restaurants stay visible", async () => {
  const tActive = await freshTable(fx.ACTIVE);
  const byQr = await api("GET", `/public/qr/${tActive.qrToken}/menu`);
  assert.equal(byQr.status, 200, byQr.text.slice(0, 200));

  const tTrial = await freshTable(fx.TRIAL);
  const bySlug = await api("GET", `/public/menu/${fx.TRIAL.slug}`);
  assert.equal(bySlug.status, 200, bySlug.text.slice(0, 200));

  const tNosub = await freshTable(fx.NOSUB);
  const noSub = await api("GET", `/public/qr/${tNosub.qrToken}/menu`);
  assert.equal(noSub.status, 200, noSub.text.slice(0, 200));
});

test("menu: suspended and expired restaurants are not customer-visible (403)", async () => {
  const tSusp = await freshTable(fx.SUSP);
  const susp = await api("GET", `/public/qr/${tSusp.qrToken}/menu`);
  assert.equal(susp.status, 403, susp.text.slice(0, 200));

  const tExp = await freshTable(fx.EXP);
  const exp = await api("GET", `/public/menu/${fx.EXP.slug}`);
  assert.equal(exp.status, 403, exp.text.slice(0, 200));
});

test("orders: active, trial, and no-subscription restaurants still accept orders (201)", async () => {
  for (const [key, rest] of [["ACTIVE", fx.ACTIVE], ["TRIAL", fx.TRIAL], ["NOSUB", fx.NOSUB]]) {
    const t = await freshTable(rest);
    const res = await api("POST", `/public/qr/${t.qrToken}/orders`, {
      body: { items: [{ menuItemId: rest.itemId, quantity: 1 }], orderKey: randomBytes(16).toString("hex") },
    });
    assert.equal(res.status, 201, `${key} public order: ${res.status} ${res.text.slice(0, 200)}`);
  }
});

test("orders: suspended/expired/past-endsAt/cancelled are rejected (403) and create nothing", async () => {
  for (const [key, rest] of [["SUSP", fx.SUSP], ["EXP", fx.EXP], ["PAST", fx.PAST], ["CANC", fx.CANC]]) {
    const t = await freshTable(rest);
    const orderKey = randomBytes(16).toString("hex");
    const res = await api("POST", `/public/qr/${t.qrToken}/orders`, {
      body: { items: [{ menuItemId: rest.itemId, quantity: 1 }], orderKey },
    });
    assert.equal(res.status, 403, `${key} public order must be 403, got ${res.status}: ${res.text.slice(0, 200)}`);
    const row = await client.query('SELECT id FROM orders WHERE "orderKey" = $1', [orderKey]);
    assert.equal(row.rows.length, 0, `${key}: no order row may be created`);
  }
});

test("cors + headers: allowed origin echoed, foreign origin gets no ACAO, headers hardened", async () => {
  const t = await freshTable(fx.ACTIVE);

  const allowed = await fetch(`${API}/public/qr/${t.qrToken}/menu`, {
    headers: { Origin: ALLOWED_ORIGIN },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("access-control-allow-origin"), ALLOWED_ORIGIN);
  assert.equal(allowed.headers.get("x-content-type-options"), "nosniff");
  assert.equal(allowed.headers.get("x-powered-by"), null);

  const evil = await fetch(`${API}/public/qr/${t.qrToken}/menu`, {
    headers: { Origin: "https://evil.example.com" },
  });
  assert.equal(evil.headers.get("access-control-allow-origin"), null);
});

test("uploads: valid PNG accepted + served; spoofed/scriptable/renamed uploads rejected", async () => {
  const PNG_1PX = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63 0000000005000001 0d0a2db40000000049454e44ae426082".replace(/\s/g, ""),
    "hex",
  );
  const auth = { Authorization: `Bearer ${fx.ACTIVE.token}` };

  async function upload(name, bytes, type) {
    const fd = new FormData();
    fd.append("name", `P12 Upload ${name}`);
    fd.append("category", "Main Course");
    fd.append("price", "150");
    fd.append("image", new Blob([bytes], { type }), name);
    const res = await fetch(`${API}/menu`, { method: "POST", headers: auth, body: fd });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: res.status, json, text };
  }

  const ok = await upload("dish.png", PNG_1PX, "image/png");
  assert.equal(ok.status, 201, `valid PNG: ${ok.status} ${ok.text.slice(0, 300)}`);
  const imageUrl = ok.json?.data?.imageUrl;
  assert.match(imageUrl ?? "", /^\/uploads\/.+\.png$/, `imageUrl=${imageUrl}`);

  const served = await fetch(`${ORIGIN_BASE}${imageUrl}`);
  assert.equal(served.status, 200, "uploaded PNG must be served under /uploads");
  assert.match(served.headers.get("content-type") ?? "", /image\/png/);

  const createdId = ok.json?.data?.id;
  const del = await api("DELETE", `/menu/${createdId}`, { headers: auth });
  assert.equal(del.status, 200, `cleanup delete: ${del.status} ${del.text.slice(0, 200)}`);
  const uploadedPath = path.join(process.cwd(), "uploads", path.basename(imageUrl));
  assert.equal(fs.existsSync(uploadedPath), false, "deleted menu item's upload must be removed from disk");

  const spoofs = [
    ["evil.html", "<script>alert(1)</script>", "image/png"],
    ["evil.svg", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "image/svg+xml"],
    ["notes.txt", "hello", "text/plain"],
    ["fake.png", "<html><script>alert(1)</script></html>", "image/png"],
    ["dish.png", PNG_1PX, "text/html"],
  ];
  for (const [name, content, type] of spoofs) {
    const res = await upload(name, content, type);
    assert.equal(res.status, 400, `${name} (${type}) must be rejected, got ${res.status}: ${res.text.slice(0, 200)}`);
  }
});
