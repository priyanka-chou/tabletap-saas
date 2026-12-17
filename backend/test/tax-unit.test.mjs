import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * TAX helper unit tests (no database):
 *  - the stored fraction representation (0.05 = 5%, 0.18 = 18%) is the only
 *    one accepted; malformed values fall back to 0 (never NaN/absurd tax).
 *  - existing orders keep their effective rate when recalculated, even after
 *    the restaurant setting changes.
 *  - rounding matches the order totals (round once, integer rupees).
 */

const { resolveTaxRate, resolveOrderTaxRate, computeTax } = await import(
  "../dist/utils/tax.js"
);

test("resolveTaxRate: accepts 0..1 fractions, rejects everything malformed", () => {
  assert.equal(resolveTaxRate({ taxRate: 0 }), 0);
  assert.equal(resolveTaxRate({ taxRate: 0.05 }), 0.05);
  assert.equal(resolveTaxRate({ taxRate: 0.18 }), 0.18);
  assert.equal(resolveTaxRate({ taxRate: 1 }), 1);

  for (const bad of [undefined, null, "0.05", 5, -0.1, 1.5, NaN, Infinity, {}]) {
    assert.equal(resolveTaxRate({ taxRate: bad }), 0, `bad value ${String(bad)}`);
  }
  assert.equal(resolveTaxRate(null), 0);
  assert.equal(resolveTaxRate(undefined), 0);
});

test("computeTax: subtotal x fraction, rounded once", () => {
  assert.equal(computeTax(1000, 0.05), 50);
  assert.equal(computeTax(1000, 0.18), 180);
  assert.equal(computeTax(1000, 0), 0);
  assert.equal(computeTax(1050, 0.18), 189);
  assert.equal(computeTax(500, 0.05), 25);
  assert.equal(computeTax(333, 0.05), 17);
});

test("resolveOrderTaxRate: preserves an existing order's effective rate over newer settings", () => {
  // Order created at 5% (1000 -> 50), settings now 18%: keep 5%.
  assert.equal(resolveOrderTaxRate({ subtotal: 1000, tax: 50 }, { taxRate: 0.18 }), 0.05);
  // Order created at 18%, settings now 0: keep 18%.
  assert.equal(resolveOrderTaxRate({ subtotal: 500, tax: 90 }, { taxRate: 0 }), 0.18);
  // No usable stored totals -> fall back to the current setting.
  assert.equal(resolveOrderTaxRate({ subtotal: 0, tax: 0 }, { taxRate: 0.18 }), 0.18);
  // Corrupted stored totals -> fall back to the current setting.
  assert.equal(resolveOrderTaxRate({ subtotal: 100, tax: 500 }, { taxRate: 0.05 }), 0.05);
  assert.equal(resolveOrderTaxRate({ subtotal: 100, tax: NaN }, { taxRate: 0.05 }), 0.05);
});
