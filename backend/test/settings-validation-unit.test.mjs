import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Mocked unit tests for validateRestaurantSettings.
 *
 * Regression: the API contract nests fields under `settings`
 * ({ settings: { taxRate, ... }, operatingHours }), but the validator read
 * known keys from the top level and passed `settings` itself through as an
 * unknown key — and because validation runs twice (route + controller),
 * the stored JSON became `{ settings: { settings: { taxRate } } }`, so the
 * configured tax rate was never found by order pricing. These tests pin
 * the unwrapped, idempotent behavior. No database required.
 *
 * Run: npm run build && node --test test/settings-validation-unit.test.mjs
 */

const { validateRestaurantSettings } = await import(
  "../dist/validations/restaurant.validation.js"
);

test("nested body: known keys land at settings top level, no extra nesting", () => {
  const out = validateRestaurantSettings({
    settings: { taxRate: 0.1, currency: "INR", customKey: 1 },
    operatingHours: { open: "09:00", close: "22:00" },
  });

  assert.equal(out.settings.taxRate, 0.1);
  assert.equal(out.settings.currency, "INR");
  assert.equal(out.settings.customKey, 1, "unknown keys inside settings pass through");
  assert.equal(out.settings.settings, undefined, "no settings.settings nesting");
  // Phase 18: legacy {open,close} input normalizes to the weekly shape.
  assert.equal(out.operatingHours.timezone, "Asia/Kolkata");
  assert.deepEqual(out.operatingHours.weekly.mon, {
    open: "09:00",
    close: "22:00",
    closed: false,
  });
  assert.deepEqual(out.operatingHours.weekly.sun, {
    open: "09:00",
    close: "22:00",
    closed: false,
  });
});

test("validation is idempotent when run twice (route + controller)", () => {
  const once = validateRestaurantSettings({
    settings: { taxRate: 0.1, currency: "INR" },
    operatingHours: { open: "09:00", close: "22:00" },
  });
  const twice = validateRestaurantSettings(once);

  assert.deepEqual(twice, once);
  assert.equal(twice.settings.taxRate, 0.1);
});

test("flat body (legacy) still validates known keys", () => {
  const out = validateRestaurantSettings({ taxRate: 0.2, currency: "USD" });
  assert.equal(out.settings.taxRate, 0.2);
  assert.equal(out.settings.currency, "USD");
});

test("nested invalid taxRate is rejected with 400", () => {
  assert.throws(
    () => validateRestaurantSettings({ settings: { taxRate: 2 } }),
    (err) => err.status === 400 && /taxRate/.test(err.message),
  );
});

test("non-object settings value is rejected with 400", () => {
  assert.throws(
    () => validateRestaurantSettings({ settings: "nope" }),
    (err) => err.status === 400 && /settings must be an object/.test(err.message),
  );
});
