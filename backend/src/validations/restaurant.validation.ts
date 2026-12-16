import { ValidationError } from "../middlewares/error.middleware.js";
import { validateOperatingHours } from "../services/operatingHours.service.js";
import { isSafeLogoUrl } from "../utils/logoUrl.js";

/** Maximum length for the restaurant description (Phase 20). */
const MAX_DESCRIPTION_LENGTH = 500;

/**
 * Validates the PUT /restaurants/me body.
 *
 * All fields are optional; a value that is present must be a string (or
 * explicit null to clear the field).
 */
export function validateUpdateRestaurant(body: unknown): {
  name?: string;
  phone?: string | null;
  address?: string | null;
  description?: string | null;
  logoUrl?: string | null;
} {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  const result: {
    name?: string;
    phone?: string | null;
    address?: string | null;
    description?: string | null;
    logoUrl?: string | null;
  } = {};

  if (raw.name !== undefined) {
    if (typeof raw.name !== "string" || raw.name.trim() === "") {
      throw new ValidationError("name must be a non-empty string when provided");
    }
    result.name = raw.name.trim();
  }
  if (raw.phone !== undefined) {
    if (raw.phone !== null && typeof raw.phone !== "string") {
      throw new ValidationError("phone must be a string or null");
    }
    result.phone = raw.phone === null ? null : String(raw.phone).trim() || null;
  }
  if (raw.address !== undefined) {
    if (raw.address !== null && typeof raw.address !== "string") {
      throw new ValidationError("address must be a string or null");
    }
    result.address =
      raw.address === null ? null : String(raw.address).trim() || null;
  }
  if (raw.description !== undefined) {
    if (raw.description !== null && typeof raw.description !== "string") {
      throw new ValidationError("description must be a string or null");
    }
    if (raw.description === null) {
      result.description = null;
    } else {
      const trimmed = raw.description.trim();
      if (trimmed.length > MAX_DESCRIPTION_LENGTH) {
        throw new ValidationError(
          `description must be at most ${MAX_DESCRIPTION_LENGTH} characters`,
        );
      }
      result.description = trimmed === "" ? null : trimmed;
    }
  }
  if (raw.logoUrl !== undefined) {
    if (raw.logoUrl !== null && typeof raw.logoUrl !== "string") {
      throw new ValidationError("logoUrl must be a string or null");
    }
    if (raw.logoUrl !== null) {
      const trimmed = String(raw.logoUrl).trim();
      if (!isSafeLogoUrl(trimmed)) {
        throw new ValidationError(
          "logoUrl must be an http(s) URL, an application-owned /uploads/ path, or null",
        );
      }
    }
    result.logoUrl =
      raw.logoUrl === null ? null : String(raw.logoUrl).trim() || null;
  }

  return result;
}

/**
 * Validates the POST /subscription/change body.
 *
 * Rules:
 * - `planKey`: required, non-empty string
 */
export function validateChangeSubscription(body: unknown): { planKey: string } {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  if (typeof raw.planKey !== "string" || raw.planKey.trim() === "") {
    throw new ValidationError("planKey is required and must be a non-empty string");
  }

  return { planKey: raw.planKey.trim().toUpperCase() };
}

/**
 * Validates the POST /subscription/request-change body.
 *
 * Rules:
 * - `planKey`: required, non-empty string
 * - `paymentReference`: optional string (free-text evidence of payment,
 *   e.g. a UPI transaction ID or a cash note). Not a payment instrument —
 *   TableTap never collects card/bank/UPI details.
 */
export function validatePlanChangeRequest(body: unknown): {
  planKey: string;
  paymentReference?: string | null;
} {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  if (typeof raw.planKey !== "string" || raw.planKey.trim() === "") {
    throw new ValidationError("planKey is required and must be a non-empty string");
  }

  const result: { planKey: string; paymentReference?: string | null } = {
    planKey: raw.planKey.trim().toUpperCase(),
  };

  if (raw.paymentReference !== undefined && raw.paymentReference !== null) {
    if (typeof raw.paymentReference !== "string") {
      throw new ValidationError("paymentReference must be a string when provided");
    }
    const trimmed = raw.paymentReference.trim();
    result.paymentReference = trimmed === "" ? null : trimmed;
  }

  return result;
}

// ─── Settings (Restaurant.settings + operatingHours) ────────────────────

/**
 * Validates the PUT /restaurants/me/settings body.
 *
 * The settings object is stored as JSON on the Restaurant row so the UI can
 * evolve without schema migrations. Only the known keys are validated; any
 * extra keys are passed through (the JSON column accepts arbitrary shapes).
 *
 * `operatingHours` is a separate optional field on the same endpoint.
 */

export interface RestaurantSettingsInput {
  currency?: string;
  taxRate?: number; // 0..1
  allowPreOrder?: boolean;
  requireTip?: boolean;
  [key: string]: unknown;
}

/**
 * Normalized operating-hours payload (Phase 18). The canonical shape
 * lives in operatingHours.service.ts; this alias keeps existing import
 * sites working. `null` in a request body clears the schedule
 * (always-open); `undefined` (omitted) leaves it untouched.
 */
export type OperatingHoursInput = import("../services/operatingHours.service.js").NormalizedOperatingHours;

const CURRENCIES = ["INR", "USD", "EUR"] as const;

function coerceBoolean(raw: unknown, field: string, required: boolean): boolean {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError(`${field} is required and must be a boolean`);
    }
    throw new ValidationError(`${field} must be a boolean when provided`);
  }
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    if (raw.trim() === "true") return true;
    if (raw.trim() === "false") return false;
  }
  throw new ValidationError(`${field} must be a boolean`);
}

function coerceTaxRate(raw: unknown, field: string, required: boolean): number {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError(`${field} is required and must be a number between 0 and 1`);
    }
    throw new ValidationError(`${field} must be a number when provided`);
  }
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    if (raw.trim() === "") {
      throw new ValidationError(`${field} must be a number between 0 and 1`);
    }
    value = Number(raw);
  } else {
    throw new ValidationError(`${field} must be a number`);
  }
  if (Number.isNaN(value) || value < 0 || value > 1) {
    throw new ValidationError(`${field} must be between 0 and 1 (e.g. 0.18 for 18%)`);
  }
  return value;
}

function coerceTime(raw: unknown, field: string): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
    throw new ValidationError(`${field} must be an HH:MM time string (24h)`);
  }
  return raw;
}

export function validateRestaurantSettings(body: unknown): {
  settings: RestaurantSettingsInput;
  operatingHours?: OperatingHoursInput | null;
} {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;

  // The API contract nests the settings fields under `settings`
  // ({ settings: { taxRate, ... }, operatingHours }); a flat body is also
  // accepted for backward compatibility. Reading the known keys from the
  // top level only (previous behavior) buried them under passthrough
  // `settings.settings…` nesting so taxRate was never applied — and this
  // validator runs twice (route + controller), compounding the wrap.
  // Unwrapping here makes repeated validation idempotent.
  let source: Record<string, unknown> = raw;
  if (raw.settings !== undefined) {
    if (raw.settings === null || typeof raw.settings !== "object" || Array.isArray(raw.settings)) {
      throw new ValidationError("settings must be an object");
    }
    source = raw.settings as Record<string, unknown>;
  }

  const settings: RestaurantSettingsInput = {};
  if (source.currency !== undefined) {
    if (typeof source.currency !== "string" || !(CURRENCIES as readonly string[]).includes(source.currency)) {
      throw new ValidationError("currency must be one of: " + CURRENCIES.join(", "));
    }
    settings.currency = source.currency;
  }
  if (source.taxRate !== undefined) {
    settings.taxRate = coerceTaxRate(source.taxRate, "taxRate", false);
  }
  if (source.allowPreOrder !== undefined) {
    settings.allowPreOrder = coerceBoolean(source.allowPreOrder, "allowPreOrder", false);
  }
  if (source.requireTip !== undefined) {
    settings.requireTip = coerceBoolean(source.requireTip, "requireTip", false);
  }
  // Pass through any other unknown keys so the UI can add fields later
  // without a backend change.
  for (const [key, value] of Object.entries(source)) {
    if (
      key !== "currency" &&
      key !== "taxRate" &&
      key !== "allowPreOrder" &&
      key !== "requireTip" &&
      key !== "operatingHours" &&
      key !== "settings" &&
      value !== undefined
    ) {
      settings[key] = value;
    }
  }

  // Phase 18: operating hours are validated/normalized by the operating-
  // hours service (weekly schedule + IANA timezone; legacy {open,close}
  // accepted and converted). Omitted = leave unchanged; explicit null
  // clears the schedule (always-open). Validation is idempotent, which
  // matters because this validator runs twice (route + controller).
  let operatingHours: OperatingHoursInput | null | undefined;
  if (raw.operatingHours !== undefined) {
    operatingHours =
      raw.operatingHours === null
        ? null
        : validateOperatingHours(raw.operatingHours);
  }

  return { settings, operatingHours };
}
