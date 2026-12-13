import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Mocked unit tests for the global error handler's upload-error mapping.
 *
 * Regression: multer failures on menu image upload (non-image file, or
 * over the 5 MB limit) fell through to the generic 500 handler. They are
 * client errors and must surface as 400 with the standard envelope.
 * No database required.
 *
 * Run: npm run build && node --test test/error-handler-unit.test.mjs
 */

const { errorHandler } = await import("../dist/middlewares/error.middleware.js");

function invoke(err) {
  const res = {
    statusCode: undefined,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  errorHandler(err, {}, res, () => {});
  return res;
}

test("MulterError LIMIT_FILE_SIZE -> 400 with size message", () => {
  const err = new Error("File too large");
  err.name = "MulterError";
  err.code = "LIMIT_FILE_SIZE";

  const res = invoke(err);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
  assert.match(res.body.message, /5 MB/);
});

test("menu fileFilter rejection -> 400 with its message", () => {
  const res = invoke(new Error("Only image files are allowed"));

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "Only image files are allowed");
});

test("generic unexpected errors still -> 500 envelope", () => {
  const res = invoke(new Error("boom"));

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.success, false);
  assert.equal(typeof res.body.message, "string");
});
