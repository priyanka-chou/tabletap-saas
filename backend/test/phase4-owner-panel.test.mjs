import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createHash, randomBytes } from "node:crypto";
import { io as socketIo } from "socket.io-client";
import { readdirSync, existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";

/**
 * PHASE 4 — Restaurant owner panel tests (backend API surface):
 *   1 Dashboard · 2 Menu CRUD/validation/availability · 3 Menu image upload
 *   4 Tables & QR · 5 Orders/notifications/Socket.IO · 6 Reports
 *   7 Profile & settings
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101):
 *   node --test test/phase4-owner-panel.test.mjs
 *
 * Fixtures: two synthetic owners created via signup + known-code OTP
 * (existing repo mechanism, no email sent) and removed in test.after with
 * scoped deletes only. Uploaded files created by this suite are tracked
 * and unlinked in cleanup. No real data is used.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";
const SOCKET_HOST = process.env.SOCKET_HOST ?? "http://localhost:3101";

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
const UPLOADS_DIR = join(fileURLToPath(new URL("../", import.meta.url)), "uploads");
const suffix = Date.now().toString(36);

const OWNER = {
  email: `phase4-owner-${suffix}@test.local`, name: "Phase4 Owner",
  restaurant: `Phase4 Bistro ${suffix}`, pw: "Phase4Owner123!", otp: "121212",
};
const OWNER2 = {
  email: `phase4-owner2-${suffix}@test.local`, name: "Phase4 Owner Two",
  restaurant: `Phase4 Second ${suffix}`, pw: "Phase4Second123!", otp: "343434",
};

const fx = { owner: {}, owner2: {} }; // userId, restaurantId, token, items{}, tables{}, orders{}, createdFiles[]
fx.owner.createdFiles = [];
fx.owner2.createdFiles = [];

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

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

async function uploadApi(method, path, token, fields, file) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  if (file) fd.append("image", new Blob([file.bytes], { type: file.mime }), file.name);
  const res = await fetch(API + path, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: fd,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

function orderKey() {
  return randomBytes(16).toString("hex");
}

function uploadsCount() {
  return readdirSync(UPLOADS_DIR).filter((f) => existsSync(join(UPLOADS_DIR, f))).length;
}

async function createOwner({ email, name, restaurant, pw, otp }) {
  const signup = await api("POST", "/auth/signup", { body: { name, restaurantName: restaurant, email, password: pw } });
  assert.equal(signup.status, 201, `fixture signup failed: ${signup.status} ${signup.text}`);
  const otpHash = createHash("sha256").update(otp).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), now() + interval '5 minutes')`,
    [`phase4-otp-${suffix}-${email}`, email, otpHash]
  );
  const verify = await api("POST", "/auth/verify-otp", { body: { email, otp } });
  assert.equal(verify.status, 200, `fixture verify failed: ${verify.status}`);
  const user = await client.query("SELECT id FROM users WHERE email = $1", [email]);
  const rest = await client.query('SELECT id FROM restaurants WHERE "ownerId" = $1', [user.rows[0].id]);
  const login = await api("POST", "/auth/login", { body: { email, password: pw } });
  assert.equal(login.status, 200, "fixture login failed");
  return { userId: user.rows[0].id, restaurantId: rest.rows[0].id, token: login.json.data.token };
}

async function menuCount(restaurantId) {
  const r = await client.query('SELECT count(*)::int AS n FROM menu_items WHERE "restaurantId" = $1', [restaurantId]);
  return r.rows[0].n;
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  Object.assign(fx.owner, await createOwner(OWNER));
  Object.assign(fx.owner2, await createOwner(OWNER2));
  fx.owner.items = {};
  fx.owner.tables = {};
  fx.owner.orders = {};
});

test.after(async () => {
  try {
    for (const f of [fx.owner, fx.owner2]) {
      if (f.restaurantId) {
        await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [f.restaurantId]).catch(() => {});
        await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [f.restaurantId]).catch(() => {});
        await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [f.restaurantId]).catch(() => {});
        await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [f.restaurantId]).catch(() => {});
        await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [f.restaurantId]).catch(() => {});
        await client.query("DELETE FROM restaurants WHERE id = $1", [f.restaurantId]).catch(() => {});
      }
    }
    for (const email of [OWNER.email, OWNER2.email]) {
      await client.query("DELETE FROM otp_verifications WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM pending_users WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM users WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM used_reset_tokens WHERE email = $1", [email]).catch(() => {});
    }
    // Unlink only files this suite created (tracked basenames).
    for (const f of [fx.owner, fx.owner2]) {
      for (const name of f.createdFiles ?? []) {
        try { unlinkSync(join(UPLOADS_DIR, name)); } catch { /* already gone */ }
      }
    }
  } finally {
    await client.end();
  }
});

// ───────────────────────── 2. Menu management ─────────────────────────

test("2a. menu creation (multipart, no file) persists items", async () => {
  const t = fx.owner.token;
  const burger = await uploadApi("POST", "/menu", t,
    { name: "P4 Burger", description: "Smashed patty", category: "Main Course", price: 100 }, null);
  assert.equal(burger.status, 201, `burger create: ${burger.status} ${burger.text}`);
  fx.owner.items.burger = burger.json.data;

  const fries = await uploadApi("POST", "/menu", t,
    { name: "P4 Fries", category: "Starters", price: 50 }, null);
  assert.equal(fries.status, 201, `fries create: ${fries.status} ${fries.text}`);
  fx.owner.items.fries = fries.json.data;

  const shake = await uploadApi("POST", "/menu", t,
    { name: "P4 Shake", category: "Drinks", price: 80 }, null);
  assert.equal(shake.status, 201, `shake create: ${shake.status} ${shake.text}`);
  fx.owner.items.shake = shake.json.data;

  const row = await client.query(
    'SELECT name, price, category, available, "restaurantId" FROM menu_items WHERE id = $1',
    [fx.owner.items.burger.id]
  );
  assert.equal(row.rows.length, 1);
  assert.equal(row.rows[0].name, "P4 Burger");
  assert.equal(row.rows[0].price, 100);
  assert.equal(row.rows[0].available, true);
  assert.equal(row.rows[0].restaurantId, fx.owner.restaurantId);
});

test("2b. menu validation: missing name/price, negative price, bad category -> 400 and no rows created", async () => {
  const t = fx.owner.token;
  const before = await menuCount(fx.owner.restaurantId);

  const cases = [
    [{ category: "Starters", price: 10 }, /name is required/],
    [{ name: "X", category: "Starters" }, /price is required/],
    [{ name: "X", category: "Starters", price: -5 }, /price must be >= 0/],
    [{ name: "X", category: "Breakfast", price: 10 }, /category must be one of/],
  ];
  for (const [fields, pattern] of cases) {
    const res = await uploadApi("POST", "/menu", t, fields, null);
    assert.equal(res.status, 400, `${JSON.stringify(fields)}: expected 400, got ${res.status}: ${res.text}`);
    assert.match(res.json.message, pattern);
  }
  assert.equal(await menuCount(fx.owner.restaurantId), before, "invalid creates must not persist rows");
});

test("2c. menu update persists (incl. multipart string price coercion)", async () => {
  const t = fx.owner.token;
  const res = await uploadApi("PATCH", `/menu/${fx.owner.items.shake.id}`, t, { price: "90" }, null);
  assert.equal(res.status, 200, `update: ${res.status} ${res.text}`);
  assert.equal(res.json.data.price, 90);

  const row = await client.query("SELECT price, name FROM menu_items WHERE id = $1", [fx.owner.items.shake.id]);
  assert.equal(row.rows[0].price, 90);
  assert.equal(row.rows[0].name, "P4 Shake", "untouched fields must be preserved");
});

test("2d. menu listing is tenant-scoped", async () => {
  const mine = await api("GET", "/menu", { token: fx.owner.token });
  assert.equal(mine.status, 200);
  const names = mine.json.data.map((i) => i.name);
  assert.ok(names.includes("P4 Burger") && names.includes("P4 Fries"));

  const other = await api("GET", "/menu", { token: fx.owner2.token });
  assert.equal(other.status, 200);
  assert.deepEqual(other.json.data, [], "owner2 must see none of owner1's items");
});

// ───────────────────────── 4. Tables and QR ─────────────────────────

test("4a. table creation assigns unique QR tokens; duplicate number rejected", async () => {
  const t = fx.owner.token;
  const t1 = await api("POST", "/tables", { token: t, body: { number: 7, capacity: 4 } });
  assert.equal(t1.status, 201, `table1: ${t1.status} ${t1.text}`);
  fx.owner.tables.t1 = t1.json.data;
  assert.ok(fx.owner.tables.t1.qrToken, "table must receive a QR token");

  const t2 = await api("POST", "/tables", { token: t, body: { number: 8, capacity: 2 } });
  assert.equal(t2.status, 201, `table2: ${t2.status} ${t2.text}`);
  fx.owner.tables.t2 = t2.json.data;
  assert.notEqual(fx.owner.tables.t2.qrToken, fx.owner.tables.t1.qrToken, "QR tokens must be unique per table");

  const dup = await api("POST", "/tables", { token: t, body: { number: 7, capacity: 2 } });
  assert.equal(dup.status, 409, `duplicate number: expected 409, got ${dup.status}: ${dup.text}`);

  const badNum = await api("POST", "/tables", { token: t, body: { number: 0, capacity: 2 } });
  assert.equal(badNum.status, 400, `number 0: expected 400, got ${badNum.status}`);
  const badCap = await api("POST", "/tables", { token: t, body: { number: 9, capacity: "x" } });
  assert.equal(badCap.status, 400, `capacity "x": expected 400, got ${badCap.status}`);
});

test("4b. table update persists; invalid status rejected", async () => {
  const t = fx.owner.token;
  const res = await api("PATCH", `/tables/${fx.owner.tables.t1.id}`, { token: t, body: { capacity: 6 } });
  assert.equal(res.status, 200, `update: ${res.status} ${res.text}`);
  const row = await client.query('SELECT capacity FROM tables WHERE id = $1', [fx.owner.tables.t1.id]);
  assert.equal(row.rows[0].capacity, 6);

  const bad = await api("PATCH", `/tables/${fx.owner.tables.t1.id}/status`, { token: t, body: { status: "Bogus" } });
  assert.equal(bad.status, 400, `bad status: expected 400, got ${bad.status}`);
});

test("4c. QR regeneration rotates the token; old token rejected, new token works", async () => {
  const t = fx.owner.token;
  const oldToken = fx.owner.tables.t2.qrToken;
  const regen = await api("POST", `/tables/${fx.owner.tables.t2.id}/regenerate-qr`, { token: t, body: {} });
  assert.equal(regen.status, 200, `regen: ${regen.status} ${regen.text}`);
  const newToken = regen.json.data.qrToken;
  assert.ok(newToken && newToken !== oldToken, "regenerated token must differ");

  const oldUse = await api("GET", `/public/qr/${oldToken}/menu`);
  assert.equal(oldUse.status, 400, `old token: expected 400, got ${oldUse.status}: ${oldUse.text}`);
  const newUse = await api("GET", `/public/qr/${newToken}/menu`);
  assert.equal(newUse.status, 200, `new token: expected 200, got ${newUse.status}`);
  fx.owner.tables.t2.qrToken = newToken;
});

test("4d. public QR menu resolves restaurant+table; invalid token rejected (400)", async () => {
  const res = await api("GET", `/public/qr/${fx.owner.tables.t1.qrToken}/menu`);
  assert.equal(res.status, 200, `qr menu: ${res.status} ${res.text.slice(0, 200)}`);
  assert.equal(res.json.data.restaurant.name, OWNER.restaurant);
  assert.equal(res.json.data.tableNumber, 7);
  const names = res.json.data.items.map((i) => i.name);
  assert.ok(names.includes("P4 Burger") && names.includes("P4 Fries"), `public menu items: ${names}`);

  const bad = await api("GET", "/public/qr/definitely-not-a-real-token/menu");
  assert.equal(bad.status, 400, `invalid token: expected 400, got ${bad.status}`);
  assert.equal(bad.json.message, "Invalid table QR code");
});

// ───────────────────────── 3. Menu image upload ─────────────────────────

test("3a. valid PNG upload creates item with file on disk, served statically; delete removes file", async () => {
  const t = fx.owner.token;
  const before = uploadsCount();
  const res = await uploadApi("POST", "/menu", t,
    { name: "P4 Plated", category: "Main Course", price: 300 },
    { bytes: PNG_1PX, mime: "image/png", name: "dish.png" });
  assert.equal(res.status, 201, `upload create: ${res.status} ${res.text}`);
  const item = res.json.data;
  assert.match(item.imageUrl, /^\/uploads\/.+-dish\.png$/, `imageUrl=${item.imageUrl}`);
  const filename = item.imageUrl.split("/").pop();
  fx.owner.createdFiles.push(filename);
  assert.equal(uploadsCount(), before + 1, "exactly one new file");
  assert.ok(existsSync(join(UPLOADS_DIR, filename)), "uploaded file must exist on disk");

  const served = await fetch(`http://localhost:3101${item.imageUrl}`);
  assert.equal(served.status, 200, "uploaded image must be served under /uploads");

  const del = await api("DELETE", `/menu/${item.id}`, { token: t });
  assert.equal(del.status, 200, `delete: ${del.status} ${del.text}`);
  assert.equal(existsSync(join(UPLOADS_DIR, filename)), false, "deleting the item must remove its uploaded file (no orphan)");
  assert.equal(uploadsCount(), before, "uploads dir back to baseline after delete");
});

test("3b. invalid file type -> 400, no record, no orphan file", async () => {
  const t = fx.owner.token;
  const filesBefore = uploadsCount();
  const countBefore = await menuCount(fx.owner.restaurantId);
  const res = await uploadApi("POST", "/menu", t,
    { name: "P4 Badtype", category: "Starters", price: 10 },
    { bytes: Buffer.from("not an image"), mime: "text/plain", name: "note.txt" });
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${res.text}`);
  assert.equal(await menuCount(fx.owner.restaurantId), countBefore);
  assert.equal(uploadsCount(), filesBefore, "rejected type must not leave a file");
});

test("3c. oversized image (>5MB) -> 400, no record, no orphan file", async () => {
  const t = fx.owner.token;
  const filesBefore = uploadsCount();
  const countBefore = await menuCount(fx.owner.restaurantId);
  const big = Buffer.alloc(5 * 1024 * 1024 + 1, 7);
  const res = await uploadApi("POST", "/menu", t,
    { name: "P4 Huge", category: "Starters", price: 10 },
    { bytes: big, mime: "image/png", name: "huge.png" });
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${res.text.slice(0, 200)}`);
  assert.match(res.json.message, /too large|max 5 MB/i);
  assert.equal(await menuCount(fx.owner.restaurantId), countBefore);
  assert.equal(uploadsCount(), filesBefore, "oversized upload must not leave a (partial) file");
});

test("3d. missing image file is allowed (item created with empty imageUrl)", async () => {
  const t = fx.owner.token;
  const res = await uploadApi("POST", "/menu", t,
    { name: "P4 NoPic", category: "Desserts", price: 60 }, null);
  assert.equal(res.status, 201, `no-file create: ${res.status} ${res.text}`);
  assert.equal(res.json.data.imageUrl, "");
  fx.owner.items.nopic = res.json.data;
});

test("3e. valid image + invalid price -> 400, no record, NO orphan file", async () => {
  const t = fx.owner.token;
  const filesBefore = uploadsCount();
  const countBefore = await menuCount(fx.owner.restaurantId);
  const res = await uploadApi("POST", "/menu", t,
    { name: "P4 OrphanProbe", category: "Starters", price: -5 },
    { bytes: PNG_1PX, mime: "image/png", name: "orphan.png" });
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${res.text}`);
  assert.equal(await menuCount(fx.owner.restaurantId), countBefore);
  assert.equal(uploadsCount(), filesBefore, "failed validation must clean up the uploaded file (no orphan)");
});

// ───────────────────────── 2b. Availability ─────────────────────────

test("2e. availability toggle persists and hides item from the public QR menu", async () => {
  const t = fx.owner.token;
  const off = await api("PATCH", `/menu/${fx.owner.items.fries.id}/availability`, { token: t, body: { available: false } });
  assert.equal(off.status, 200, `toggle off: ${off.status} ${off.text}`);
  assert.equal(off.json.data.available, false);

  const pub = await api("GET", `/public/qr/${fx.owner.tables.t1.qrToken}/menu`);
  assert.equal(pub.status, 200);
  assert.ok(!pub.json.data.items.some((i) => i.name === "P4 Fries"), "unavailable item must not appear on the public menu");

  const bad = await api("PATCH", `/menu/${fx.owner.items.fries.id}/availability`, { token: t, body: { available: "yes" } });
  assert.equal(bad.status, 400, `non-boolean available: expected 400, got ${bad.status}`);

  const on = await api("PATCH", `/menu/${fx.owner.items.fries.id}/availability`, { token: t, body: { available: true } });
  assert.equal(on.status, 200);
  assert.equal(on.json.data.available, true);
});

test("2f. menu delete removes the item; re-delete -> 404", async () => {
  const t = fx.owner.token;
  const del = await api("DELETE", `/menu/${fx.owner.items.shake.id}`, { token: t });
  assert.equal(del.status, 200, `delete: ${del.status} ${del.text}`);
  const row = await client.query("SELECT id FROM menu_items WHERE id = $1", [fx.owner.items.shake.id]);
  assert.equal(row.rows.length, 0);
  const again = await api("DELETE", `/menu/${fx.owner.items.shake.id}`, { token: t });
  assert.equal(again.status, 404, `re-delete: expected 404, got ${again.status}`);
});

// ───────────────────────── 5. Orders ─────────────────────────

test("5a. public QR order lands on the right restaurant/table with server-computed total", async () => {
  const key = orderKey();
  const res = await api("POST", `/public/qr/${fx.owner.tables.t1.qrToken}/orders`, {
    body: { items: [{ menuItemId: fx.owner.items.burger.id, quantity: 2 }], orderKey: key },
  });
  assert.equal(res.status, 201, `public order: ${res.status} ${res.text.slice(0, 300)}`);
  assert.equal(res.json.data.total, 200, "2 × ₹100 Burger, taxRate unset (0)");
  assert.equal(res.json.data.status, "New");
  // Public response intentionally omits the order id (trackingToken is the
  // capability) — resolve it from the test DB by idempotency key.
  const row = await client.query('SELECT id FROM orders WHERE "orderKey" = $1', [key]);
  assert.equal(row.rows.length, 1);
  fx.owner.orders.o1 = { ...res.json.data, id: row.rows[0].id };

  const tbl = await client.query('SELECT status FROM tables WHERE id = $1', [fx.owner.tables.t1.id]);
  assert.equal(tbl.rows[0].status, "Occupied", "ordering marks the table Occupied");
});

test("5b. owner creates orders; listing + status filter scoped to owner", async () => {
  const t = fx.owner.token;
  const o2 = await api("POST", "/orders", {
    token: t,
    body: { tableId: fx.owner.tables.t2.id, items: [{ name: "P4 Burger", price: 100, quantity: 1 }], orderKey: orderKey() },
  });
  assert.equal(o2.status, 201, `owner order2: ${o2.status} ${o2.text.slice(0, 300)}`);
  fx.owner.orders.o2 = o2.json.data;

  const o3 = await api("POST", "/orders", {
    token: t,
    body: { items: [{ name: "P4 Fries", price: 50, quantity: 3 }], orderKey: orderKey() },
  });
  assert.equal(o3.status, 201, `owner order3: ${o3.status} ${o3.text.slice(0, 300)}`);
  fx.owner.orders.o3 = o3.json.data;

  const list = await api("GET", "/orders", { token: t });
  assert.equal(list.status, 200);
  const ids = (list.json.data.orders ?? list.json.data).map((o) => o.id);
  assert.ok(ids.includes(fx.owner.orders.o1.id) && ids.includes(o2.json.data.id) && ids.includes(o3.json.data.id));

  const fresh = await api("GET", "/orders?status=New", { token: t });
  const freshIds = (fresh.json.data.orders ?? fresh.json.data).map((o) => o.id);
  assert.ok(freshIds.includes(fx.owner.orders.o2.id), "status filter must include New orders");
});

test("5c. status workflow: step-by-step only; terminal states release the table", async () => {
  const t = fx.owner.token;
  const jump = await api("PATCH", `/orders/${fx.owner.orders.o2.id}/status`, { token: t, body: { status: "Completed" } });
  assert.equal(jump.status, 400, `New->Completed skip: expected 400, got ${jump.status}: ${jump.text}`);

  for (const status of ["Preparing", "Ready", "Served", "Completed"]) {
    const res = await api("PATCH", `/orders/${fx.owner.orders.o1.id}/status`, { token: t, body: { status } });
    assert.equal(res.status, 200, `to ${status}: ${res.status} ${res.text}`);
    assert.equal(res.json.data.status, status);
  }
  const done = await client.query('SELECT status, "completedAt" FROM orders WHERE id = $1', [fx.owner.orders.o1.id]);
  assert.equal(done.rows[0].status, "Completed");
  assert.ok(done.rows[0].completedAt, "completedAt must be stamped");

  const tbl = await client.query('SELECT status FROM tables WHERE id = $1', [fx.owner.tables.t1.id]);
  assert.equal(tbl.rows[0].status, "Available", "completing releases the table");

  const cancel = await api("PATCH", `/orders/${fx.owner.orders.o3.id}/status`, { token: t, body: { status: "Cancelled" } });
  assert.equal(cancel.status, 200, `cancel: ${cancel.status} ${cancel.text}`);
  assert.equal(cancel.json.data.status, "Cancelled");
});

test("5d. tenant isolation: owner2 cannot read or modify owner1 orders", async () => {
  const t2 = fx.owner2.token;
  const read = await api("GET", `/orders/${fx.owner.orders.o1.id}`, { token: t2 });
  assert.equal(read.status, 404, `foreign read: expected 404, got ${read.status}`);
  const write = await api("PATCH", `/orders/${fx.owner.orders.o1.id}/status`, { token: t2, body: { status: "Preparing" } });
  assert.equal(write.status, 404, `foreign write: expected 404, got ${write.status}`);
  const list = await api("GET", "/orders", { token: t2 });
  assert.equal(list.status, 200);
  const ids = (list.json.data.orders ?? list.json.data).map((o) => o.id);
  assert.ok(!ids.includes(fx.owner.orders.o1.id), "owner2 list must not contain owner1 orders");
});

// ───────────────────────── 1. Dashboard ─────────────────────────

test("1a. dashboard statistics reflect real orders (no hardcoded values)", async () => {
  const res = await api("GET", "/dashboard", { token: fx.owner.token });
  assert.equal(res.status, 200, `dashboard: ${res.status} ${res.text.slice(0, 200)}`);
  const d = res.json.data;
  // Today: o1 (200, Completed), o2 (100, New); o3 (150, Cancelled) excluded.
  assert.equal(d.today.totalOrders, 2);
  assert.equal(d.today.completedOrders, 1);
  assert.equal(d.today.revenue, 200, "dashboard revenue = sum of orders completed today");
  assert.equal(d.today.pendingOrders, 1);
  const recentIds = d.recentOrders.map((o) => o.id);
  assert.ok(recentIds.includes(fx.owner.orders.o1.id) && recentIds.includes(fx.owner.orders.o2.id));
  const o1Recent = d.recentOrders.find((o) => o.id === fx.owner.orders.o1.id);
  assert.match(o1Recent.itemsSummary, /2x P4 Burger/);
  assert.equal(d.topItems[0].name, "P4 Burger");
  assert.equal(d.topItems[0].quantity, 3, "2 (public) + 1 (owner) across non-cancelled orders");
});

test("1b. dashboard empty state for a fresh owner; unauthenticated -> 401 (frontend error contract)", async () => {
  const res = await api("GET", "/dashboard", { token: fx.owner2.token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.data.today, { totalOrders: 0, completedOrders: 0, pendingOrders: 0, revenue: 0 });
  assert.deepEqual(res.json.data.recentOrders, []);
  assert.deepEqual(res.json.data.topItems, []);

  const anon = await api("GET", "/dashboard");
  assert.equal(anon.status, 401, `no token: expected 401, got ${anon.status}`);
});

// ───────────────────────── 6. Reports ─────────────────────────

test("6a. reports Today: cancelled excluded; per-item and per-table stats correct", async () => {
  const res = await api("GET", "/reports?range=Today", { token: fx.owner.token });
  assert.equal(res.status, 200, `reports: ${res.status} ${res.text.slice(0, 200)}`);
  const d = res.json.data;
  assert.equal(d.summary.revenue, 300, "o1 200 + o2 100 (cancelled o3 excluded)");
  assert.equal(d.summary.orders, 2);
  assert.equal(d.summary.avgOrderValue, 150);

  const burger = d.items.find((i) => i.name === "P4 Burger");
  assert.ok(burger, "P4 Burger must appear in item stats");
  assert.equal(burger.quantity, 3);
  assert.equal(burger.revenue, 300, "item revenue must be Σ(price×qty) = 200 + 100, not Σprice × Σqty");
  assert.ok(!d.items.some((i) => i.name === "P4 Fries"), "cancelled-only item must be excluded");

  const usage = Object.fromEntries(d.tableUsage.map((u) => [u.tableNumber, u]));
  assert.equal(usage[7]?.orderCount, 1);
  assert.equal(usage[7]?.share, 50);
  assert.equal(usage[8]?.orderCount, 1);
  assert.equal(usage[8]?.share, 50);
});

test("6b. reports: default range = Today; custom empty range zeroed; bogus range -> 400", async () => {
  const def = await api("GET", "/reports", { token: fx.owner.token });
  assert.equal(def.status, 200);
  assert.equal(def.json.data.summary.revenue, 300, "no params defaults to Today");
  assert.equal(def.json.data.summary.orders, 2);

  const empty = await api("GET", "/reports?range=Custom&from=2020-01-01&to=2020-01-02", { token: fx.owner.token });
  assert.equal(empty.status, 200, `custom empty: ${empty.status} ${empty.text.slice(0, 200)}`);
  assert.deepEqual(empty.json.data.summary, { revenue: 0, orders: 0, avgOrderValue: 0 });
  assert.deepEqual(empty.json.data.items, []);
  assert.deepEqual(empty.json.data.tableUsage, []);
  assert.ok(empty.json.data.sales.daily.every((x) => x.revenue === 0 && x.orders === 0), "daily series zero-filled");

  const bogus = await api("GET", "/reports?range=Bogus", { token: fx.owner.token });
  assert.equal(bogus.status, 400, `bogus range: expected 400, got ${bogus.status}`);

  const week = await api("GET", "/reports?range=7%20Days", { token: fx.owner.token });
  assert.equal(week.status, 200);
  assert.equal(week.json.data.summary.revenue, 300);
  assert.equal(week.json.data.summary.orders, 2);
});

// ───────────────────────── 5b. Socket.IO events ─────────────────────────

test("5e. socket: owner room receives order:new and order:status; other tenant receives neither", async () => {
  const connect = (token) => new Promise((resolve) => {
    const socket = socketIo(SOCKET_HOST, {
      transports: ["websocket"],
      extraHeaders: { Authorization: `Bearer ${token}` },
      reconnection: false,
    });
    const timer = setTimeout(() => { socket.close(); resolve({ ok: false, socket: null }); }, 8000);
    socket.on("connect", () => { clearTimeout(timer); resolve({ ok: true, socket }); });
    socket.on("connect_error", () => { clearTimeout(timer); socket.close(); resolve({ ok: false, socket: null }); });
  });
  const waitEvent = (socket, event, ms) => new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    socket.once(event, (payload) => { clearTimeout(timer); resolve(payload); });
  });

  const mine = await connect(fx.owner.token);
  const theirs = await connect(fx.owner2.token);
  assert.equal(mine.ok, true, "owner socket must connect");
  assert.equal(theirs.ok, true, "owner2 socket must connect");

  try {
    const gotNew = waitEvent(mine.socket, "order:new", 6000);
    const gotNewForeign = waitEvent(theirs.socket, "order:new", 6000);
    const key4 = orderKey();
    const placed = await api("POST", `/public/qr/${fx.owner.tables.t1.qrToken}/orders`, {
      body: { items: [{ menuItemId: fx.owner.items.burger.id, quantity: 1 }], orderKey: key4 },
    });
    assert.equal(placed.status, 201, `socket-test public order: ${placed.status} ${placed.text.slice(0, 200)}`);
    const row4 = await client.query('SELECT id FROM orders WHERE "orderKey" = $1', [key4]);
    assert.equal(row4.rows.length, 1);
    fx.owner.orders.o4 = { ...placed.json.data, id: row4.rows[0].id };

    const newPayload = await gotNew;
    assert.ok(newPayload, "owner must receive order:new");
    assert.equal(newPayload.id, fx.owner.orders.o4.id);

    const foreign = await gotNewForeign;
    assert.equal(foreign, null, "other tenant must NOT receive order:new");

    const gotStatus = waitEvent(mine.socket, "order:status", 6000);
    const patch = await api("PATCH", `/orders/${fx.owner.orders.o4.id}/status`, {
      token: fx.owner.token, body: { status: "Preparing" },
    });
    assert.equal(patch.status, 200);
    const statusPayload = await gotStatus;
    assert.ok(statusPayload, "owner must receive order:status");
    assert.equal(statusPayload.orderId, fx.owner.orders.o4.id);
    assert.equal(statusPayload.status, "Preparing");
  } finally {
    mine.socket?.close();
    theirs.socket?.close();
  }
});

// ───────────────────────── 5c. Notifications ─────────────────────────

test("5f. notifications: creation on order events, listing, mark-read, mark-all, tenant isolation", async () => {
  const t = fx.owner.token;
  const list = await api("GET", "/notifications", { token: t });
  assert.equal(list.status, 200, `list: ${list.status} ${list.text.slice(0, 200)}`);
  const notifs = list.json.data.notifications ?? list.json.data;
  assert.ok(Array.isArray(notifs) && notifs.length >= 2, "order events must have created notifications");

  const newNotif = notifs.find((n) => n.type === "ORDER_NEW" && n.orderId === fx.owner.orders.o1.id);
  assert.ok(newNotif, "ORDER_NEW notification for the public order must exist");
  assert.ok(notifs.some((n) => n.type === "ORDER_STATUS" && n.orderId === fx.owner.orders.o1.id),
    "ORDER_STATUS notifications for status changes must exist");

  const unread = await api("GET", "/notifications/unread-count", { token: t });
  assert.equal(unread.status, 200);
  const unreadCount = unread.json.data.count ?? unread.json.data;
  assert.ok(unreadCount >= 2, `expected >=2 unread, got ${unreadCount}`);

  const mark = await api("PATCH", `/notifications/${newNotif.id}/read`, { token: t, body: {} });
  assert.equal(mark.status, 200, `mark read: ${mark.status} ${mark.text.slice(0, 200)}`);

  const foreign = await api("PATCH", `/notifications/${newNotif.id}/read`, { token: fx.owner2.token, body: {} });
  assert.equal(foreign.status, 404, `foreign mark-read: expected 404, got ${foreign.status}`);

  const all = await api("PATCH", "/notifications/read-all", { token: t, body: {} });
  assert.equal(all.status, 200, `mark-all: ${all.status}`);
  const after = await api("GET", "/notifications/unread-count", { token: t });
  assert.equal(after.json.data.count ?? after.json.data, 0);

  const otherList = await api("GET", "/notifications", { token: fx.owner2.token });
  const otherNotifs = otherList.json.data.notifications ?? otherList.json.data;
  assert.deepEqual(otherNotifs, [], "owner2 must see none of owner1's notifications");
});

// ───────────────────────── 4b. Table deletion ─────────────────────────

test("4e. table deletion removes the table and kills its QR token", async () => {
  const t = fx.owner.token;
  const token = fx.owner.tables.t2.qrToken;
  const del = await api("DELETE", `/tables/${fx.owner.tables.t2.id}`, { token: t });
  assert.equal(del.status, 200, `delete table: ${del.status} ${del.text}`);

  const pub = await api("GET", `/public/qr/${token}/menu`);
  assert.equal(pub.status, 400, `deleted table token: expected 400, got ${pub.status}`);

  const row = await client.query("SELECT id FROM tables WHERE id = $1", [fx.owner.tables.t2.id]);
  assert.equal(row.rows.length, 0);
});

// ───────────────────────── 7. Profile and settings ─────────────────────────

test("7a. profile update persists (name/phone/address) and validates input", async () => {
  const t = fx.owner.token;
  const res = await api("PUT", "/restaurants/me", {
    token: t, body: { phone: "+91-9000000001", address: "Phase4 Street 1" },
  });
  assert.equal(res.status, 200, `profile update: ${res.status} ${res.text.slice(0, 200)}`);
  assert.equal(res.json.data.phone, "+91-9000000001");

  const row = await client.query('SELECT phone, address FROM restaurants WHERE id = $1', [fx.owner.restaurantId]);
  assert.equal(row.rows[0].phone, "+91-9000000001");
  assert.equal(row.rows[0].address, "Phase4 Street 1");

  const badName = await api("PUT", "/restaurants/me", { token: t, body: { name: "" } });
  assert.equal(badName.status, 400, `empty name: expected 400, got ${badName.status}`);
  const badPhone = await api("PUT", "/restaurants/me", { token: t, body: { phone: 123 } });
  assert.equal(badPhone.status, 400, `numeric phone: expected 400, got ${badPhone.status}`);

  const anon = await api("PUT", "/restaurants/me", { body: { phone: "x" } });
  assert.equal(anon.status, 401, `no token: expected 401, got ${anon.status}`);
});

test("7b. settings update persists at top level (taxRate applied, not nested); validation + tenant isolation", async () => {
  const t = fx.owner.token;
  const res = await api("PUT", "/restaurants/me/settings", {
    token: t,
    body: {
      settings: { taxRate: 0.18, currency: "INR", allowPreOrder: true },
      operatingHours: { open: "09:00", close: "21:00" },
    },
  });
  assert.equal(res.status, 200, `settings update: ${res.status} ${res.text.slice(0, 300)}`);

  const got = await api("GET", "/restaurants/me/settings", { token: t });
  assert.equal(got.status, 200);
  const settings = got.json.data.settings ?? got.json.data;
  assert.equal(settings.taxRate, 0.18, "taxRate must apply at the settings top level");
  assert.equal(settings.settings, undefined, "settings must not be double-nested (settings.settings)");

  const row = await client.query('SELECT settings, "operatingHours" FROM restaurants WHERE id = $1', [fx.owner.restaurantId]);
  assert.equal(row.rows[0].settings.taxRate, 0.18);
  assert.equal(row.rows[0].operatingHours.weekly.mon.open, "09:00");
  assert.equal(row.rows[0].operatingHours.weekly.mon.close, "21:00");

  const badTax = await api("PUT", "/restaurants/me/settings", { token: t, body: { settings: { taxRate: 1.5 } } });
  assert.equal(badTax.status, 400, `taxRate 1.5: expected 400, got ${badTax.status}`);
  const badCur = await api("PUT", "/restaurants/me/settings", { token: t, body: { settings: { currency: "GBP" } } });
  assert.equal(badCur.status, 400, `currency GBP: expected 400, got ${badCur.status}`);
  const badHours = await api("PUT", "/restaurants/me/settings", {
    token: t, body: { operatingHours: { open: "9am" } },
  });
  assert.equal(badHours.status, 400, `bad open time: expected 400, got ${badHours.status}`);

  const anon = await api("PUT", "/restaurants/me/settings", { body: { settings: { taxRate: 0 } } });
  assert.equal(anon.status, 401, `no token: expected 401, got ${anon.status}`);

  // Tenant isolation: owner2's settings change must not touch owner1's.
  const otherSet = await api("PUT", "/restaurants/me/settings", {
    token: fx.owner2.token, body: { settings: { taxRate: 0.1 } },
  });
  assert.equal(otherSet.status, 200);
  const mineAgain = await api("GET", "/restaurants/me/settings", { token: t });
  const mineSettings = mineAgain.json.data.settings ?? mineAgain.json.data;
  assert.equal(mineSettings.taxRate, 0.18, "owner1 taxRate unchanged by owner2 update");
});
