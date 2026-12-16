import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import bcrypt from "bcrypt";
import path from "node:path";
import fs from "node:fs";
import "dotenv/config";

/**
 * PHASE 20 live profile/logo integration tests (isolated stack:
 * backend :3101 Brevo-disabled, database tabletap_test_audit):
 *   - description create/update via PUT /restaurants/me (validation:
 *     501 chars rejected, null clears) and description in the public
 *     menu DTO.
 *   - logoUrl scheme validation on PUT /restaurants/me (http(s) and
 *     /uploads/ allowed; javascript:/data:/file:/protocol-relative
 *     rejected).
 *   - logo upload (POST /api/restaurants/me/logo, OWNER only) with a
 *     valid PNG (200 + /uploads/ path + file on disk); SVG and fake
 *     png (bad magic bytes) rejected with 400; >5 MB rejected.
 *   - logo replacement unlinks only the previous owned file.
 *   - DELETE /api/restaurants/me/logo (OWNER only) clears logoUrl and
 *     unlinks the owned file.
 *   - MANAGER/staff upload/remove denied with 403; staff may view the
 *     logo via the profile endpoints.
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

const UPLOADS_DIR = path.join(process.cwd(), "uploads");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Runtime artifacts we created in the uploads dir (cleaned in test.after).
const createdLogoFiles = [];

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

async function apiFile(method, p, { auth, fileName, fileType, content }) {
  const form = new FormData();
  form.append("logo", new Blob([content], { type: fileType }), fileName);
  const headers = {};
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const res = await fetch(API + p, { method, headers, body: form });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

async function seedRest(key) {
  const userId = `p20user${key}_${suffix}`;
  const email = `p20${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,$2,$3,$4,'OWNER', now())",
    [userId, `P20 ${key}`, email, await bcrypt.hash("ownerpass123", 10)],
  );
  const restId = `p20rest${key}_${suffix}`;
  const slug = `p20-${key.toLowerCase()}_${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,$3,$4,\'Active\', now())',
    [restId, userId, `P20 ${key}`, slug],
  );
  await client.query(
    'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,\'TRIALING\', now(), $4)',
    [`p20sub${key}_${suffix}`, restId, fx.planIds.FREE_TRIAL, new Date(Date.now() + 14 * 864e5)],
  );
  const login = await api("POST", "/auth/login", { body: { email, password: "ownerpass123" } });
  assert.equal(login.status, 200, login.text.slice(0, 200));
  const rec = { key, userId, email, restId, slug, ownerToken: login.json.data.token };
  fx.rests.push(rec);
  return rec;
}

async function seedStaffToken(rest, key, role) {
  seq += 1;
  const email = `p20${key.toLowerCase()}_${suffix}@test.local`;
  await client.query(
    'INSERT INTO staff (id, "restaurantId", name, email, role, status, "passwordHash", "tokenVersion", "updatedAt") VALUES ($1,$2,$3,$4,$5,\'Active\',$6,1, now())',
    [`p20staff${key}_${suffix}`, rest.restId, `P20 ${key}`, email, role, await bcrypt.hash("staffpass123", 10)],
  );
  const login = await api("POST", "/auth/staff/login", {
    body: { restaurantSlug: rest.slug, email, password: "staffpass123" },
  });
  assert.equal(login.status, 200, login.text.slice(0, 200));
  return login.json.data.token;
}

const SVG = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
const FAKE_PNG = Buffer.from("<html><script>alert(1)</script></html>");
const PNG = Buffer.concat([PNG_MAGIC, Buffer.alloc(4)]);
const BIG = Buffer.alloc(6 * 1024 * 1024);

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
  fx.r1 = await seedRest("R1");
  fx.managerToken = await seedStaffToken(fx.r1, "MGR", "Manager");
  fx.waiterToken = await seedStaffToken(fx.r1, "WAI", "Waiter");
});

test.after(async () => {
  for (const file of createdLogoFiles) {
    try { fs.unlinkSync(file); } catch { /* best effort */ }
  }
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

test("description: create/update via PUT /restaurants/me and in the public DTO", async () => {
  let r = await api("PUT", "/restaurants/me", {
    auth: fx.r1.ownerToken,
    body: { description: "A cozy neighbourhood cafe" },
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.equal(r.json.data.description, "A cozy neighbourhood cafe");

  r = await api("PUT", "/restaurants/me", {
    auth: fx.r1.ownerToken,
    body: { description: "x".repeat(501) },
  });
  assert.equal(r.status, 400, "501 chars must be rejected");

  r = await api("PUT", "/restaurants/me", {
    auth: fx.r1.ownerToken,
    body: { description: null },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.description, null);

  r = await api("PUT", "/restaurants/me", {
    auth: fx.r1.ownerToken,
    body: { description: "Public description" },
  });
  assert.equal(r.status, 200);

  // Public-safe DTO exposes the description.
  const pub = await api("GET", `/public/menu/${fx.r1.slug}`);
  assert.equal(pub.status, 200, pub.text.slice(0, 200));
  assert.equal(pub.json.data.restaurant.description, "Public description");
});

test("logoUrl: strict scheme validation on PUT /restaurants/me", async () => {
  let r = await api("PUT", "/restaurants/me", {
    auth: fx.r1.ownerToken,
    body: { logoUrl: "https://cdn.example.com/logo.png" },
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.equal(r.json.data.logoUrl, "https://cdn.example.com/logo.png");

  for (const bad of ["javascript:alert(1)", "data:image/png;base64,AAAA", "file:///etc/passwd", "//evil.com/x", "relative.png"]) {
    r = await api("PUT", "/restaurants/me", { auth: fx.r1.ownerToken, body: { logoUrl: bad } });
    assert.equal(r.status, 400, `expected 400 for ${bad}`);
  }

  r = await api("PUT", "/restaurants/me", { auth: fx.r1.ownerToken, body: { logoUrl: null } });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.logoUrl, null);

  // Safe app-owned path is allowed by the profile update endpoint.
  r = await api("PUT", "/restaurants/me", {
    auth: fx.r1.ownerToken,
    body: { logoUrl: "/uploads/phase20-manual.png" },
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.equal(r.json.data.logoUrl, "/uploads/phase20-manual.png");
  r = await api("PUT", "/restaurants/me", { auth: fx.r1.ownerToken, body: { logoUrl: null } });
  assert.equal(r.status, 200);
});

test("logo upload: valid PNG accepted (OWNER only), SVG/fake png/oversize rejected", async () => {
  // SVG must be rejected (not in allowlist).
  let r = await apiFile("POST", "/restaurants/me/logo", {
    auth: fx.r1.ownerToken,
    fileName: "logo.svg",
    fileType: "image/svg+xml",
    content: SVG,
  });
  assert.equal(r.status, 400, r.text.slice(0, 200));

  // Fake PNG (HTML content) must be rejected by the magic-byte check.
  r = await apiFile("POST", "/restaurants/me/logo", {
    auth: fx.r1.ownerToken,
    fileName: "logo.png",
    fileType: "image/png",
    content: FAKE_PNG,
  });
  assert.equal(r.status, 400, r.text.slice(0, 200));

  // Oversized (> 5 MB) must be rejected.
  r = await apiFile("POST", "/restaurants/me/logo", {
    auth: fx.r1.ownerToken,
    fileName: "big.png",
    fileType: "image/png",
    content: BIG,
  });
  assert.equal(r.status, 400, r.text.slice(0, 200));
  assert.match(r.text, /too large/i, "oversize must report the 5 MB limit");

  // Valid PNG (magic bytes only, like the phase 12 checks).
  r = await apiFile("POST", "/restaurants/me/logo", {
    auth: fx.r1.ownerToken,
    fileName: "logo.png",
    fileType: "image/png",
    content: PNG,
  });
  assert.equal(r.status, 200, r.text.slice(0, 300));
  assert.ok(r.json.data.logoUrl.startsWith("/uploads/"), "logoUrl must be an app-owned /uploads/ path");
  const logoFile = path.join(UPLOADS_DIR, path.basename(r.json.data.logoUrl.replace("/uploads/", "")));
  assert.ok(fs.existsSync(logoFile), "uploaded logo file must exist on disk");
  createdLogoFiles.push(logoFile);

  // Manager may not upload (403) and waiter may not remove (403).
  r = await apiFile("POST", "/restaurants/me/logo", {
    auth: fx.managerToken,
    fileName: "x.png",
    fileType: "image/png",
    content: PNG,
  });
  assert.equal(r.status, 403, "manager must not upload logos");

  r = await api("DELETE", "/restaurants/me/logo", { auth: fx.waiterToken });
  assert.equal(r.status, 403, "waiter must not remove logos");

  // Staff (manager) may view the logo via the profile endpoints.
  const view = await api("GET", "/restaurants/me", { auth: fx.managerToken });
  assert.equal(view.status, 200);
  assert.ok(view.json.data.logoUrl.startsWith("/uploads/"), "manager can view the logoUrl");
});

test("logo replacement: previous owned file unlinked, new file kept", async () => {
  const firstFile = createdLogoFiles[0];
  assert.ok(firstFile, "first logo file should be tracked");

  // Upload a second logo (replacement).
  let r = await apiFile("POST", "/restaurants/me/logo", {
    auth: fx.r1.ownerToken,
    fileName: "logo.png",
    fileType: "image/png",
    content: PNG,
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.ok(r.json.data.logoUrl.startsWith("/uploads/"));
  const newFile = path.join(UPLOADS_DIR, path.basename(r.json.data.logoUrl.replace("/uploads/", "")));
  assert.ok(fs.existsSync(newFile), "new logo file exists");
  createdLogoFiles.push(newFile);

  // The first uploaded file must have been removed (it was the previous owned logo).
  assert.equal(fs.existsSync(firstFile), false, "previous owned file must be unlinked after replacement");
  // Only the current logo file remains among the tracked ones.
  for (const f of createdLogoFiles) {
    assert.equal(fs.existsSync(f), f === newFile, `file ${path.basename(f)} should exist only for the current logo`);
  }
});

test("cross-tenant isolation: owner B cannot affect or see restaurant A's logo", async () => {
  // Seed a second tenant (restaurant B) with its own owner.
  const r2 = await seedRest("R2");

  // Owner A uploads a logo; restaurant B's stored logoUrl must stay null.
  let r = await apiFile("POST", "/restaurants/me/logo", {
    auth: fx.r1.ownerToken,
    fileName: "logo.png",
    fileType: "image/png",
    content: PNG,
  });
  assert.equal(r.status, 200, r.text.slice(0, 300));
  const fileA = path.join(UPLOADS_DIR, path.basename(r.json.data.logoUrl.replace("/uploads/", "")));
  assert.ok(fs.existsSync(fileA));
  createdLogoFiles.push(fileA);

  let bProfile = await api("GET", "/restaurants/me", { auth: r2.ownerToken });
  assert.equal(bProfile.status, 200, bProfile.text.slice(0, 200));
  assert.equal(bProfile.json.data.id, r2.restId, "owner B resolves only their own restaurant");
  assert.equal(bProfile.json.data.logoUrl, null, "restaurant B logoUrl unaffected by A's upload");

  // Owner B uploads their own logo; A's file and logoUrl must stay intact.
  r = await apiFile("POST", "/restaurants/me/logo", {
    auth: r2.ownerToken,
    fileName: "logo.png",
    fileType: "image/png",
    content: PNG,
  });
  assert.equal(r.status, 200, r.text.slice(0, 300));
  const fileB = path.join(UPLOADS_DIR, path.basename(r.json.data.logoUrl.replace("/uploads/", "")));
  assert.ok(fs.existsSync(fileB));
  createdLogoFiles.push(fileB);
  assert.notEqual(fileB, fileA, "each tenant gets its own distinct stored file");

  const aProfile = await api("GET", "/restaurants/me", { auth: fx.r1.ownerToken });
  assert.equal(aProfile.status, 200);
  assert.ok(aProfile.json.data.logoUrl.startsWith("/uploads/"));
  assert.ok(fs.existsSync(fileA), "A's logo file remains after B's upload");

  // B cannot remove A's logo: B's delete only clears B's logoUrl.
  const delB = await api("DELETE", "/restaurants/me/logo", { auth: r2.ownerToken });
  assert.equal(delB.status, 200, delB.text.slice(0, 200));
  assert.equal(delB.json.data.logoUrl, null);
  assert.equal(fs.existsSync(fileB), false, "B's owned file unlinked by B's delete");
  assert.equal(fs.existsSync(fileA), true, "A's owned file untouched by B's delete");
  const aAfter = await api("GET", "/restaurants/me", { auth: fx.r1.ownerToken });
  assert.equal(aAfter.status, 200);
  assert.ok(aAfter.json.data.logoUrl.startsWith("/uploads/"), "A's logoUrl untouched by B's delete");

  // Cleanup A's logo for subsequent tests.
  const delA = await api("DELETE", "/restaurants/me/logo", { auth: fx.r1.ownerToken });
  assert.equal(delA.status, 200);
  assert.equal(fs.existsSync(fileA), false);
  createdLogoFiles.length = 0;
});

test("logo removal: DELETE /restaurants/me/logo clears the DB field and unlinks the file", async () => {
  const r = await api("DELETE", "/restaurants/me/logo", { auth: fx.r1.ownerToken });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.equal(r.json.data.logoUrl, null, "logoUrl must be null after removal");

  // The current owned file should be unlinked.
  for (const f of createdLogoFiles) {
    assert.equal(fs.existsSync(f), false, `logo file should be unlinked: ${path.basename(f)}`);
  }
  createdLogoFiles.length = 0;

  // Manager may view the logo (still null here) via the profile endpoints.
  const view = await api("GET", "/restaurants/me", { auth: fx.managerToken });
  assert.equal(view.status, 200);
  assert.equal(view.json.data.logoUrl, null);
});
