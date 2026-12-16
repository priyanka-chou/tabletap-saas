import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * PHASE 20 unit tests (isolated, no database):
 *  - validateUpdateRestaurant: description rules (string/null/empty/length)
 *    and strict logoUrl scheme validation (http(s) + /uploads/ allowed;
 *    javascript:/data:/file:/protocol-relative/arbitrary paths rejected).
 *  - logoUrl utils: isSafeLogoUrl, isOwnedUploadPath,
 *    ownedUploadFilePath, unlinkOwnedUpload (only /uploads/ files touched).
 *  - uploadRestaurantLogo / removeRestaurantLogo cleanup semantics with
 *    stubbed prisma delegates (previous owned file unlinked only after
 *    a successful DB update; the newly uploaded file removed if the DB
 *    update fails).
 *  - the extracted image-upload verify middleware (no file → pass;
 *    mismatched magic bytes → file deleted + error).
 *
 * Run: npm run build && node --test test/phase20-profile-logo-unit.test.mjs
 */

const { validateUpdateRestaurant } = await import(
  "../dist/validations/restaurant.validation.js"
);
const {
  isSafeLogoUrl,
  isOwnedUploadPath,
  ownedUploadFilePath,
  unlinkOwnedUpload,
} = await import("../dist/utils/logoUrl.js");
const { verifyUploadedImageSignature } = await import(
  "../dist/middlewares/imageUpload.js"
);
const { prisma } = await import("../dist/config/prisma.js");
const restaurantService = await import("../dist/services/restaurant.service.js");

// ── validateUpdateRestaurant ────────────────────────────────────────────

test("profile validation: description accept/reject", () => {
  // String is trimmed and stored.
  const r = validateUpdateRestaurant({ description: "  Tasty food  " });
  assert.equal(r.description, "Tasty food");

  // Explicit null clears; empty string also clears (consistent with
  // phone/address handling).
  assert.equal(validateUpdateRestaurant({ description: null }).description, null);
  assert.equal(validateUpdateRestaurant({ description: "" }).description, null);

  // Length limit: 500 ok, 501 rejected.
  assert.equal(
    validateUpdateRestaurant({ description: "x".repeat(500) }).description,
    "x".repeat(500),
  );
  assert.throws(
    () => validateUpdateRestaurant({ description: "x".repeat(501) }),
    /description must be at most 500 characters/,
  );

  // Non-string, non-null rejected.
  assert.throws(
    () => validateUpdateRestaurant({ description: 5 }),
    /description must be a string or null/,
  );
});

test("profile validation: logoUrl scheme rules", () => {
  // Allowed: absolute http(s) URLs and app-owned /uploads/ paths.
  assert.equal(
    validateUpdateRestaurant({ logoUrl: "https://cdn.example.com/l.png" }).logoUrl,
    "https://cdn.example.com/l.png",
  );
  assert.equal(
    validateUpdateRestaurant({ logoUrl: "http://example.com/l.png" }).logoUrl,
    "http://example.com/l.png",
  );
  assert.equal(
    validateUpdateRestaurant({ logoUrl: "/uploads/abc.png" }).logoUrl,
    "/uploads/abc.png",
  );
  // Allowed: null (clear).
  assert.equal(validateUpdateRestaurant({ logoUrl: null }).logoUrl, null);

  // Rejected: unsafe schemes and non-allowed shapes.
  for (const bad of [
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "file:///etc/passwd",
    "//evil.com/x",
    "relative.png",
    "/uploads/a/b.png",
    "/uploads/../etc/passwd",
  ]) {
    assert.throws(
      () => validateUpdateRestaurant({ logoUrl: bad }),
      /logoUrl must be an http\(s\) URL, an application-owned \/uploads\/ path, or null/,
      `expected rejection for ${JSON.stringify(bad)}`,
    );
  }
});

// ── logoUrl utils ──────────────────────────────────────────────────────

test("isSafeLogoUrl: allow http(s) absolute URLs and /uploads/ paths only", () => {
  assert.equal(isSafeLogoUrl("https://cdn.example.com/l.png"), true);
  assert.equal(isSafeLogoUrl("http://example.com/l.png"), true);
  assert.equal(isSafeLogoUrl("/uploads/abc.png"), true);
  assert.equal(isSafeLogoUrl("javascript:alert(1)"), false);
  assert.equal(isSafeLogoUrl("data:image/png;base64,AAAA"), false);
  assert.equal(isSafeLogoUrl("file:///etc/passwd"), false);
  assert.equal(isSafeLogoUrl("//evil.com/x"), false);
  assert.equal(isSafeLogoUrl("relative.png"), false);
  assert.equal(isSafeLogoUrl("/uploads/a/b.png"), false);
  assert.equal(isSafeLogoUrl("/uploads/../etc/passwd"), false);
});

test("isOwnedUploadPath / ownedUploadFilePath only accept app-owned /uploads/ paths", () => {
  assert.equal(isOwnedUploadPath("/uploads/abc.png"), true);
  assert.equal(isOwnedUploadPath("/uploads/a/b.png"), false);
  assert.equal(isOwnedUploadPath("https://cdn.example.com/l.png"), false);
  assert.equal(isOwnedUploadPath(null), false);
  assert.equal(isOwnedUploadPath(undefined), false);

  assert.equal(
    ownedUploadFilePath("/uploads/abc.png"),
    path.join(process.cwd(), "uploads", "abc.png"),
  );
  assert.equal(ownedUploadFilePath("https://cdn.example.com/l.png"), null);
  assert.equal(ownedUploadFilePath(null), null);
});

test("unlinkOwnedUpload removes only owned /uploads/ files", () => {
  const dir = path.join(process.cwd(), "uploads");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "phase20-unlink-test.png");
  fs.writeFileSync(file, "x");
  assert.ok(fs.existsSync(file));

  unlinkOwnedUpload("/uploads/phase20-unlink-test.png");
  assert.equal(fs.existsSync(file), false, "owned file should be unlinked");

  // External URLs are never touched (no throw, no fs access).
  unlinkOwnedUpload("https://cdn.example.com/l.png");
  unlinkOwnedUpload(null);
});

// ── Service cleanup semantics (stubbed prisma delegates) ──────────────

const stubRestaurant = (overrides = {}) => ({
  id: "rest1",
  name: "Test Restaurant",
  slug: "test-restaurant",
  phone: null,
  address: null,
  description: null,
  logoUrl: null,
  status: "Active",
  ...overrides,
});

const origFindUnique = prisma.restaurant.findUnique;
const origUpdate = prisma.restaurant.update;

test("uploadRestaurantLogo: previous owned file unlinked only after successful DB update", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p20-logo-"));
  const filePath = path.join(dir, "newlogo.png");
  fs.writeFileSync(filePath, "png");

  const prevFile = path.join(process.cwd(), "uploads", "phase20-prev-test.png");
  fs.mkdirSync(path.dirname(prevFile), { recursive: true });
  fs.writeFileSync(prevFile, "old");

  prisma.restaurant.findUnique = async () =>
    stubRestaurant({ logoUrl: "/uploads/phase20-prev-test.png" });
  prisma.restaurant.update = async (args) => stubRestaurant(args.data);

  try {
    const updated = await restaurantService.uploadRestaurantLogo("rest1", filePath);
    assert.equal(updated.logoUrl, "/uploads/newlogo.png");
    // New upload is kept; only the previous owned file is unlinked.
    assert.ok(fs.existsSync(filePath), "newly uploaded file must be kept");
    assert.equal(fs.existsSync(prevFile), false, "previous owned file must be unlinked");
  } finally {
    prisma.restaurant.findUnique = origFindUnique;
    prisma.restaurant.update = origUpdate;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("uploadRestaurantLogo: DB failure removes the newly uploaded file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p20-logo-"));
  const filePath = path.join(dir, "newlogo.png");
  fs.writeFileSync(filePath, "png");

  prisma.restaurant.findUnique = async () => stubRestaurant({ logoUrl: null });
  prisma.restaurant.update = async () => {
    throw new Error("db down");
  };

  try {
    await assert.rejects(
      () => restaurantService.uploadRestaurantLogo("rest1", filePath),
      /db down/,
    );
    assert.equal(fs.existsSync(filePath), false, "newly uploaded file must be removed on DB failure");
  } finally {
    prisma.restaurant.findUnique = origFindUnique;
    prisma.restaurant.update = origUpdate;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("removeRestaurantLogo: clears logoUrl and unlinks only owned files", async () => {
  const prevFile = path.join(process.cwd(), "uploads", "phase20-prev-test.png");
  fs.mkdirSync(path.dirname(prevFile), { recursive: true });
  fs.writeFileSync(prevFile, "old");

  prisma.restaurant.findUnique = async () =>
    stubRestaurant({ logoUrl: "/uploads/phase20-prev-test.png" });
  prisma.restaurant.update = async (args) => stubRestaurant(args.data);

  try {
    const updated = await restaurantService.removeRestaurantLogo("rest1");
    assert.equal(updated.logoUrl, null);
    assert.equal(fs.existsSync(prevFile), false, "owned file should be unlinked");
  } finally {
    prisma.restaurant.findUnique = origFindUnique;
    prisma.restaurant.update = origUpdate;
  }
});

// ── Extracted image-upload verify middleware ───────────────────────────

test("verifyUploadedImageSignature: no file passes through; bad magic bytes delete the file", () => {
  // No file → pass.
  let passed = false;
  verifyUploadedImageSignature({}, {}, () => {
    passed = true;
  });
  assert.equal(passed, true);

  // File with wrong magic bytes: rejected and the file is deleted.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p20-verify-"));
  const file = path.join(dir, "fake.png");
  fs.writeFileSync(file, "<html><script>alert(1)</script></html>");

  const req = { file: { path: file, filename: file } };
  let err = null;
  verifyUploadedImageSignature(req, {}, (e) => {
    err = e;
  });
  assert.ok(err instanceof Error, "expected an error");
  assert.equal(err.message, "Only image files are allowed");
  assert.equal(fs.existsSync(file), false, "bad file should be deleted");
  fs.rmSync(dir, { recursive: true, force: true });
});
