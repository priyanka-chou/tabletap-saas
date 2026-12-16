import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * PHASE 12 — mocked unit tests for the security hardening:
 *   1. CORS allowlist is fail-closed (no wildcard reflection, prod-safe
 *      defaults, dev localhost defaults only outside production).
 *   2. Upload validation: extension↔MIME allowlist + magic-byte check
 *      (spoofed .html/.svg/.txt and renamed non-image content rejected,
 *      real png/jpeg bytes accepted).
 *   3. JWT verification pins HS256 and still rejects expired tokens on
 *      every verify path (socket, authenticate, reset-token middleware).
 *   4. Public menu/order enforcement: suspended and expired/cancelled
 *      subscriptions are rejected (403) on the unauthenticated surface;
 *      active/trial/no-subscription and the ADMIN_EMAIL owner's
 *      restaurant remain allowed (mirrors `authenticate`).
 *
 * Prisma delegates are stubbed in-memory — no database or server needed.
 *
 * Run: npm run build && node --test test/phase12-security-unit.test.mjs
 */

const { prisma } = await import("../dist/config/prisma.js");
const {
  parseCorsOrigins,
  getAllowedOrigins,
  isOriginAllowed,
} = await import("../dist/config/cors.js");
const {
  validatedImageExtension,
  detectImageType,
  hasValidImageSignature,
} = await import("../dist/utils/uploadValidation.js");
const { verifySocketToken } = await import("../dist/socket.js");
const { authenticate } = await import("../dist/middlewares/authenticate.js");
const { resetTokenMiddleware } = await import(
  "../dist/middlewares/resetToken.middleware.js"
);
const {
  getPublicMenuByQrToken,
  createPublicOrder,
} = await import("../dist/services/public.service.js");

// ── Env / Prisma stub bookkeeping (restored after every test) ──────────────

const savedEnv = { ...process.env };
const originals = {
  tableFindFirst: prisma.table.findFirst,
  tableFindUnique: prisma.table.findUnique,
  subscriptionFindUnique: prisma.subscription.findUnique,
  userFindUnique: prisma.user.findUnique,
  menuItemFindMany: prisma.menuItem.findMany,
  menuCategoryFindMany: prisma.menuCategory.findMany,
};

afterEach(() => {
  prisma.table.findFirst = originals.tableFindFirst;
  prisma.table.findUnique = originals.tableFindUnique;
  prisma.subscription.findUnique = originals.subscriptionFindUnique;
  prisma.user.findUnique = originals.userFindUnique;
  prisma.menuItem.findMany = originals.menuItemFindMany;
  prisma.menuCategory.findMany = originals.menuCategoryFindMany;
  for (const key of ["CORS_ORIGIN", "NODE_ENV", "JWT_SECRET", "ADMIN_EMAIL"]) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

// ── 1. CORS ─────────────────────────────────────────────────────────────────

test("cors: parse trims entries, drops empties and the wildcard", () => {
  assert.deepEqual(
    parseCorsOrigins(" https://app.example.com , http://localhost:5173,"),
    ["https://app.example.com", "http://localhost:5173"],
  );
  assert.deepEqual(parseCorsOrigins("*"), []);
  assert.deepEqual(parseCorsOrigins("*, https://app.example.com"), [
    "https://app.example.com",
  ]);
  assert.deepEqual(parseCorsOrigins(undefined), []);
  assert.deepEqual(parseCorsOrigins(""), []);
});

test("cors: configured origins are enforced in production", () => {
  process.env.CORS_ORIGIN = "https://app.example.com";
  process.env.NODE_ENV = "production";
  assert.deepEqual(getAllowedOrigins(), ["https://app.example.com"]);
  assert.equal(isOriginAllowed("https://app.example.com"), true);
  assert.equal(isOriginAllowed("https://evil.example.com"), false);
  // No-Origin requests (curl/server-to-server) are not CORS requests.
  assert.equal(isOriginAllowed(undefined), true);
});

test("cors: unset in production fails closed (no cross-origin browser access)", () => {
  delete process.env.CORS_ORIGIN;
  process.env.NODE_ENV = "production";
  assert.deepEqual(getAllowedOrigins(), []);
  assert.equal(isOriginAllowed("https://evil.example.com"), false);
  assert.equal(isOriginAllowed("http://localhost:5173"), false);
  assert.equal(isOriginAllowed(undefined), true);
});

test("cors: unset outside production defaults to local Vite origins only", () => {
  delete process.env.CORS_ORIGIN;
  process.env.NODE_ENV = "development";
  assert.equal(isOriginAllowed("http://localhost:5173"), true);
  assert.equal(isOriginAllowed("http://localhost:5174"), true);
  assert.equal(isOriginAllowed("https://evil.example.com"), false);
});

// ── 2. Upload validation ────────────────────────────────────────────────────

test("upload: extension↔MIME allowlist accepts legit pairs, canonicalises jpeg", () => {
  assert.equal(validatedImageExtension("dish.png", "image/png"), ".png");
  assert.equal(validatedImageExtension("dish.JPG", "image/jpeg"), ".jpg");
  assert.equal(validatedImageExtension("dish.jpeg", "image/jpg"), ".jpg");
  assert.equal(validatedImageExtension("dish.webp", "image/webp"), ".webp");
  assert.equal(validatedImageExtension("dish.gif", "image/gif"), ".gif");
});

test("upload: spoofed or scriptable types are rejected", () => {
  // The Phase-12 hole: scriptable / non-image extensions smuggled in
  // behind an image MIME type.
  assert.equal(validatedImageExtension("evil.html", "image/png"), null);
  assert.equal(validatedImageExtension("evil.svg", "image/svg+xml"), null);
  assert.equal(validatedImageExtension("notes.txt", "image/png"), null);
  assert.equal(validatedImageExtension("dish.png", "text/html"), null);
  // Mismatched pair (png name, jpeg MIME) is not trusted either.
  assert.equal(validatedImageExtension("dish.png", "image/jpeg"), null);
  assert.equal(validatedImageExtension("../../etc/passwd", "image/png"), null);
});

test("upload: magic bytes must match the claimed type", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p12-upload-"));
  try {
    const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    assert.equal(detectImageType(pngHead), "png");
    assert.equal(detectImageType(Buffer.from("<html><script>")), null);

    const realPng = path.join(dir, "real.png");
    fs.writeFileSync(realPng, Buffer.concat([pngHead, Buffer.from("rest")]));
    assert.equal(hasValidImageSignature(realPng, ".png"), true);
    assert.equal(hasValidImageSignature(realPng, ".jpg"), false);

    const renamedHtml = path.join(dir, "fake.png");
    fs.writeFileSync(renamedHtml, "<html><script>alert(1)</script></html>");
    assert.equal(hasValidImageSignature(renamedHtml, ".png"), false);

    assert.equal(hasValidImageSignature(path.join(dir, "missing.png"), ".png"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── 3. JWT pinning / expiry ─────────────────────────────────────────────────

const UNIT_SECRET = "phase12-unit-secret";

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}

test("jwt: socket verifier accepts HS256, rejects expired and alg=none", () => {
  process.env.JWT_SECRET = UNIT_SECRET;
  const good = jwt.sign(
    { id: "u1", email: "a@test.local", role: "OWNER" },
    UNIT_SECRET,
    { expiresIn: "5m" },
  );
  const claims = verifySocketToken(good);
  assert.equal(claims?.id, "u1");

  const expired = jwt.sign(
    { id: "u1", email: "a@test.local", role: "OWNER" },
    UNIT_SECRET,
    { expiresIn: "-10s" },
  );
  assert.equal(verifySocketToken(expired), null);

  // Hand-crafted alg=none token (no signature) must never verify.
  const noneToken = `${b64url({ alg: "none", typ: "JWT" })}.${b64url({ id: "u1", email: "a@test.local" })}.`;
  assert.equal(verifySocketToken(noneToken), null);
  assert.equal(verifySocketToken(undefined), null);
  assert.equal(verifySocketToken("not-a-jwt"), null);
});

test("jwt: authenticate rejects expired tokens with 401 before any DB access", async () => {
  process.env.JWT_SECRET = UNIT_SECRET;
  const expired = jwt.sign(
    { id: "u1", email: "a@test.local", role: "OWNER" },
    UNIT_SECRET,
    { expiresIn: "-10s" },
  );
  await assert.rejects(
    authenticate(
      { headers: { authorization: `Bearer ${expired}` }, path: "/api/orders" },
      {},
      () => {},
    ),
    (err) => err.status === 401 && /expired/i.test(err.message),
  );
});

test("jwt: reset-token middleware rejects login tokens and expired reset tokens", () => {
  process.env.JWT_SECRET = UNIT_SECRET;
  const loginToken = jwt.sign(
    { id: "u1", email: "a@test.local", role: "OWNER" },
    UNIT_SECRET,
    { expiresIn: "5m" },
  );
  assert.throws(
    () => resetTokenMiddleware({ body: { resetToken: loginToken } }, {}, () => {}),
    (err) => err.status === 401,
  );

  const expiredReset = jwt.sign(
    { id: "u1", email: "a@test.local", purpose: "password-reset" },
    UNIT_SECRET,
    { expiresIn: "-10s" },
  );
  assert.throws(
    () => resetTokenMiddleware({ body: { resetToken: expiredReset } }, {}, () => {}),
    (err) => err.status === 401 && /expired/i.test(err.message),
  );
});

// ── 4. Public subscription enforcement (stubbed Prisma) ─────────────────────

function makeRestaurant(overrides = {}) {
  return {
    id: "rest-1",
    ownerId: "owner-1",
    name: "Unit Rest",
    slug: "unit-rest",
    phone: null,
    address: null,
    logoUrl: null,
    settings: null,
    operatingHours: null,
    status: "Active",
    ...overrides,
  };
}

function stubPublicSurface({ restaurant, subscription, ownerEmail }) {
  prisma.table.findUnique = async () => ({
    id: "table-1",
    number: 3,
    enabled: true,
    restaurant,
  });
  prisma.table.findFirst = async () => ({
    id: "table-1",
    number: 3,
    enabled: true,
    restaurant,
  });
  prisma.subscription.findUnique = async () => subscription;
  prisma.menuCategory.findMany = async () => [];
  prisma.user.findUnique = async () => ({ email: ownerEmail });
  prisma.menuItem.findMany = async () => [];
}

function future(days) {
  return new Date(Date.now() + days * 864e5);
}
function past(days) {
  return new Date(Date.now() - days * 864e5);
}

const isUnavailable403 = (err) =>
  err.status === 403 &&
  err.message === "This restaurant is not currently accepting orders.";

test("public: suspended restaurant menu is not customer-visible (403)", async () => {
  process.env.ADMIN_EMAIL = "operator@test.local";
  stubPublicSurface({
    restaurant: makeRestaurant({ status: "Suspended" }),
    subscription: { status: "TRIALING", endsAt: future(7) },
    ownerEmail: "owner@test.local",
  });
  await assert.rejects(getPublicMenuByQrToken("qr-1"), isUnavailable403);
});

test("public: expired subscription blocks menu and orders (403)", async () => {
  process.env.ADMIN_EMAIL = "operator@test.local";
  stubPublicSurface({
    restaurant: makeRestaurant(),
    subscription: { status: "EXPIRED", endsAt: future(7) },
    ownerEmail: "owner@test.local",
  });
  await assert.rejects(getPublicMenuByQrToken("qr-1"), isUnavailable403);
  await assert.rejects(
    createPublicOrder("qr-1", { items: [{ menuItemId: "m1", quantity: 1 }] }),
    isUnavailable403,
  );
});

test("public: past-endsAt and CANCELLED subscriptions block orders (403)", async () => {
  process.env.ADMIN_EMAIL = "operator@test.local";
  stubPublicSurface({
    restaurant: makeRestaurant(),
    subscription: { status: "ACTIVE", endsAt: past(1) },
    ownerEmail: "owner@test.local",
  });
  await assert.rejects(
    createPublicOrder("qr-1", { items: [{ menuItemId: "m1", quantity: 1 }] }),
    isUnavailable403,
  );

  stubPublicSurface({
    restaurant: makeRestaurant(),
    subscription: { status: "CANCELLED", endsAt: future(7) },
    ownerEmail: "owner@test.local",
  });
  await assert.rejects(
    createPublicOrder("qr-1", { items: [{ menuItemId: "m1", quantity: 1 }] }),
    isUnavailable403,
  );
});

test("public: active/trial/no-subscription menus remain visible", async () => {
  process.env.ADMIN_EMAIL = "operator@test.local";
  for (const subscription of [
    { status: "ACTIVE", endsAt: future(7) },
    { status: "TRIALING", endsAt: future(7) },
    null, // mirrors authenticate: no subscription row → not blocked
  ]) {
    stubPublicSurface({
      restaurant: makeRestaurant(),
      subscription,
      ownerEmail: "owner@test.local",
    });
    const menu = await getPublicMenuByQrToken("qr-1");
    assert.equal(menu.tableNumber, 3);
    assert.equal(menu.restaurant.slug, "unit-rest");
  }
});

test("public: ADMIN_EMAIL owner's restaurant is exempt (never lock out operator)", async () => {
  process.env.ADMIN_EMAIL = "operator@test.local";
  stubPublicSurface({
    restaurant: makeRestaurant({ status: "Suspended" }),
    subscription: { status: "EXPIRED", endsAt: past(1) },
    ownerEmail: "Operator@Test.Local", // case-insensitive, as elsewhere
  });
  const menu = await getPublicMenuByQrToken("qr-1");
  assert.equal(menu.restaurant.slug, "unit-rest");
});
