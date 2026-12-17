/**
 * Tax helpers shared by order creation and recalculation.
 *
 * The restaurant tax rate is stored in `Restaurant.settings.taxRate` as a
 * DECIMAL FRACTION (0.05 = 5%, 0.18 = 18%). These helpers are the single
 * place that interprets it, so no caller can introduce a percentage/fraction
 * unit mismatch.
 */

/** Maximum valid tax rate (100%). */
const MAX_TAX_RATE = 1;

/**
 * Read a usable tax rate from a restaurant settings JSON value.
 *
 * Defensive by design: a missing, non-numeric, non-finite, negative or
 * out-of-range stored value resolves to 0 rather than producing NaN or an
 * absurd tax. Settings are validated on write, so this only guards legacy or
 * manually corrupted rows.
 */
export function resolveTaxRate(settings: unknown): number {
  const raw =
    settings && typeof settings === "object"
      ? (settings as { taxRate?: unknown }).taxRate
      : undefined;
  return typeof raw === "number" &&
    Number.isFinite(raw) &&
    raw >= 0 &&
    raw <= MAX_TAX_RATE
    ? raw
    : 0;
}

/**
 * The effective tax rate an existing order was created with, derived from
 * its stored totals. Used when recalculating an order (e.g. line-item
 * cancellation) so a later settings change can never retroactively alter a
 * historical order. Falls back to the restaurant setting when the stored
 * totals carry no usable information.
 */
export function resolveOrderTaxRate(
  order: { subtotal: number; tax: number },
  settings: unknown,
): number {
  if (order.subtotal > 0) {
    const implied = order.tax / order.subtotal;
    if (Number.isFinite(implied) && implied >= 0 && implied <= MAX_TAX_RATE) {
      return implied;
    }
  }
  return resolveTaxRate(settings);
}

/** Tax amount in integer rupees (rounded once, matching order totals). */
export function computeTax(subtotal: number, taxRate: number): number {
  return Math.round(subtotal * taxRate);
}
