import { ValidationError } from "../middlewares/error.middleware.js";

/**
 * Validation for dynamic menu categories (Phase 19).
 * Category names are restaurant-owned free text: trimmed, 1–40 chars.
 * Uniqueness (case-insensitive, per restaurant) is enforced in the
 * service layer against the DB, not here.
 */

export const CATEGORY_NAME_MAX_LENGTH = 40;

export interface CreateMenuCategoryInput {
  name: string;
  sortOrder?: number;
}

export interface UpdateMenuCategoryInput {
  name?: string;
  sortOrder?: number;
  active?: boolean;
}

function coerceName(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new ValidationError("name is required and must be a non-empty string");
  }
  const name = raw.trim();
  if (name.length > CATEGORY_NAME_MAX_LENGTH) {
    throw new ValidationError(
      `name must be at most ${CATEGORY_NAME_MAX_LENGTH} characters`,
    );
  }
  return name;
}

function coerceSortOrder(raw: unknown): number {
  const value =
    typeof raw === "string" ? Number(raw) : (raw as number);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new ValidationError("sortOrder must be a non-negative integer");
  }
  return value;
}

export function validateCreateMenuCategory(body: unknown): CreateMenuCategoryInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  const out: CreateMenuCategoryInput = { name: coerceName(raw.name) };
  if (raw.sortOrder !== undefined) out.sortOrder = coerceSortOrder(raw.sortOrder);
  return out;
}

export function validateUpdateMenuCategory(body: unknown): UpdateMenuCategoryInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  const out: UpdateMenuCategoryInput = {};
  if (raw.name !== undefined) out.name = coerceName(raw.name);
  if (raw.sortOrder !== undefined) out.sortOrder = coerceSortOrder(raw.sortOrder);
  if (raw.active !== undefined) {
    if (typeof raw.active !== "boolean") {
      throw new ValidationError("active must be a boolean");
    }
    out.active = raw.active;
  }
  return out;
}

export function validateReorderCategories(body: unknown): { order: string[] } {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = (body as Record<string, unknown>).order;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ValidationError("order is required and must be a non-empty array of category ids");
  }
  const order = raw.map((entry, i) => {
    if (typeof entry !== "string" || entry.trim() === "") {
      throw new ValidationError(`order[${i}] must be a non-empty string`);
    }
    return entry.trim();
  });
  if (new Set(order).size !== order.length) {
    throw new ValidationError("order must not contain duplicate category ids");
  }
  return { order };
}

export function validateDeleteMenuCategory(body: unknown): {
  reassignToCategoryId?: string;
} {
  if (body === undefined || body === null) return {};
  if (typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = (body as Record<string, unknown>).reassignToCategoryId;
  if (raw === undefined) return {};
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new ValidationError("reassignToCategoryId must be a non-empty string");
  }
  return { reassignToCategoryId: raw.trim() };
}
