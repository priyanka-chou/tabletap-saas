import { ValidationError } from "../middlewares/error.middleware.js";

/**
 * Menu item validation — pure body validators for POST /menu and
 * PATCH /menu/:id.
 *
 * The request body can arrive in two shapes:
 *
 * 1. JSON — every field keeps its native type (price: number,
 *    available: boolean).
 * 2. multipart/form-data — multer leaves every non-file field as a string,
 *    so price arrives as "120" and available as "true" / "false".
 *
 * Both shapes must produce the same clean, normalised object so the
 * service layer never has to deal with string-coerced values.
 *
 * No req/res, no database, no authentication logic lives here — this
 * module is a pure function of `body`.
 */

// ─── Shared constants ────────────────────────────────────────────────────

/**
 * The four categories the frontend and backend agree on. Kept as a const
 * tuple so TypeScript infers the exact string union.
 */
export const MENU_CATEGORIES = [
  "Starters",
  "Main Course",
  "Drinks",
  "Desserts",
] as const;

export type MenuCategory = (typeof MENU_CATEGORIES)[number];

// ─── Field coercion helpers ──────────────────────────────────────────────

/**
 * Coerce a raw value into a trimmed non-empty string.
 *
 * Throws a `ValidationError` (400) when the value is not a string, is
 * empty/whitespace-only, or (in the `required` case) is `undefined`.
 */
function coerceString(
  raw: unknown,
  field: string,
  required: boolean,
): string {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError(`${field} is required and must be a non-empty string`);
    }
    throw new ValidationError(`${field} must be a string when provided`);
  }

  if (raw === null || typeof raw !== "string") {
    throw new ValidationError(`${field} must be a string when provided`);
  }

  const trimmed = raw.trim();
  if (trimmed === "") {
    if (required) {
      throw new ValidationError(`${field} is required and must be a non-empty string`);
    }
    // Optional field that was present but empty — treat as absent.
    // (Callers decide whether to keep "" or drop the field.)
  }

  return trimmed;
}

/**
 * Coerce a raw value into a non-negative number.
 *
 * Accepts:
 * - number values (JSON bodies)
 * - numeric strings (multipart/form-data: "120")
 *
 * Throws a `ValidationError` (400) when the value is missing, not a
 * number or numeric string, NaN, or negative.
 */
function coercePrice(raw: unknown, required: boolean): number {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError("price is required and must be a number >= 0");
    }
    throw new ValidationError("price must be a number when provided");
  }

  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    // Multipart: every scalar arrives as a string.
    if (raw.trim() === "") {
      throw new ValidationError("price must be a number >= 0");
    }
    value = Number(raw);
  } else {
    throw new ValidationError("price must be a number");
  }

  if (Number.isNaN(value)) {
    throw new ValidationError("price must be a valid number");
  }
  if (value < 0) {
    throw new ValidationError("price must be >= 0");
  }

  return value;
}

/**
 * Coerce a raw value into a boolean.
 *
 * Accepts:
 * - actual booleans (JSON bodies)
 * - "true" / "false" strings (multipart/form-data)
 *
 * Throws a `ValidationError` (400) when the value is neither of those.
 */
function coerceAvailable(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;

  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if (lower === "true") return true;
    if (lower === "false") return false;
  }

  throw new ValidationError('available must be a boolean or the string "true" / "false"');
}

function coerceCategory(
  raw: unknown,
  required: boolean,
): MenuCategory {
  const value = coerceString(raw, "category", required);
  if (!(MENU_CATEGORIES as readonly string[]).includes(value)) {
    throw new ValidationError(
      `category must be one of: ${MENU_CATEGORIES.join(", ")}`,
    );
  }
  return value as MenuCategory;
}

/**
 * Validates the POST /menu body.
 *
 * Rules:
 * - `name`: required, non-empty string
 * - `description`: optional string (defaults to "" when absent)
 * - `category`: required, must be one of MENU_CATEGORIES
 * - `price`: required, number >= 0 (string numbers from multipart are
 *   coerced)
 * - `available`: optional, boolean or "true"/"false" string (defaults to
 *   `true` when absent, matching the DB default)
 * - `imageUrl`: optional string
 *
 * Returns a clean object ready for the service layer — no `undefined`
 * optional fields that the caller has to special-case.
 */
export function validateCreateMenuItem(body: unknown): {
  name: string;
  description: string;
  category: MenuCategory;
  price: number;
  available: boolean;
  imageUrl: string;
} {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;

  // --- name (required) ---
  const name = coerceString(raw.name, "name", true);

  // --- description (optional) ---
  const description =
    raw.description !== undefined ? coerceString(raw.description, "description", false) : "";

  // --- category (required, must be a known value) ---
  const category = coerceCategory(raw.category, true);

  // --- price (required, number >= 0) ---
  const price = coercePrice(raw.price, true);

  // --- available (optional, boolean or "true"/"false") ---
  const available =
    raw.available !== undefined ? coerceAvailable(raw.available) : true;

  // --- imageUrl (optional) ---
  const imageUrl =
    raw.imageUrl !== undefined ? coerceString(raw.imageUrl, "imageUrl", false) : "";

  return { name, description, category, price, available, imageUrl };
}

// ─── update ──────────────────────────────────────────────────────────────

/**
 * Validates the PATCH /menu/:id body.
 *
 * Every field is optional; when present, it must satisfy the same rules
 * as the create validator. Absent fields are simply omitted from the
 * result so the service layer can pass it straight to Prisma's `update`
 * without touching existing values.
 *
 * Returns a clean partial object — only the fields the caller actually
 * provided appear in the result.
 */
export function validateUpdateMenuItem(body: unknown): {
  name?: string;
  description?: string;
  category?: MenuCategory;
  price?: number;
  available?: boolean;
  imageUrl?: string;
} {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;
  const result: {
    name?: string;
    description?: string;
    category?: MenuCategory;
    price?: number;
    available?: boolean;
    imageUrl?: string;
  } = {};

  if (raw.name !== undefined) {
    result.name = coerceString(raw.name, "name", true);
  }

  if (raw.description !== undefined) {
    result.description = coerceString(raw.description, "description", false);
  }

  if (raw.category !== undefined) {
    result.category = coerceCategory(raw.category, true);
  }

  if (raw.price !== undefined) {
    result.price = coercePrice(raw.price, true);
  }

  if (raw.available !== undefined) {
    result.available = coerceAvailable(raw.available);
  }

  if (raw.imageUrl !== undefined) {
    result.imageUrl = coerceString(raw.imageUrl, "imageUrl", false);
  }

  return result;
}
