import { ValidationError } from "../middlewares/error.middleware.js";

/**
 * Validation for the Tables module.
 *
 * Every mutation is scoped to the caller's restaurant, so the validators
 * only need to check the shape of the incoming fields — restaurant scoping
 * happens in the service layer.
 */

export const TABLE_STATUSES = ["Available", "Occupied", "Reserved"] as const;
export type TableStatus = (typeof TABLE_STATUSES)[number];

export interface CreateTableInput {
  number: number;
  capacity: number;
  status: TableStatus;
  enabled?: boolean;
}

export interface UpdateTableInput {
  number?: number;
  capacity?: number;
  status?: TableStatus;
  enabled?: boolean;
}

/** Coerce a raw value into a positive integer >= 1. */
function coercePositiveInt(raw: unknown, field: string, required: boolean): number {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError(`${field} is required and must be a positive integer`);
    }
    throw new ValidationError(`${field} must be a number when provided`);
  }
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    if (raw.trim() === "") {
      throw new ValidationError(`${field} must be a positive integer`);
    }
    value = Number(raw);
  } else {
    throw new ValidationError(`${field} must be a number`);
  }
  if (!Number.isInteger(value) || value < 1) {
    throw new ValidationError(`${field} must be a positive integer`);
  }
  return value;
}

function coerceStatus(raw: unknown, required: boolean): TableStatus {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError("status is required and must be one of: " + TABLE_STATUSES.join(", "));
    }
    throw new ValidationError("status must be one of: " + TABLE_STATUSES.join(", "));
  }
  if (typeof raw !== "string" || !(TABLE_STATUSES as unknown as string[]).includes(raw)) {
    throw new ValidationError("status must be one of: " + TABLE_STATUSES.join(", "));
  }
  return raw as TableStatus;
}

/** Coerce a raw value into a boolean. */
function coerceBoolean(raw: unknown, field: string): boolean {
  if (typeof raw !== "boolean") {
    throw new ValidationError(`${field} must be a boolean`);
  }
  return raw;
}

export function validateCreateTable(body: unknown): CreateTableInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  const number = coercePositiveInt(raw.number, "number", true);
  const capacity = coercePositiveInt(raw.capacity, "capacity", true);
  const status: TableStatus =
    raw.status === undefined ? "Available" : coerceStatus(raw.status, true);
  const enabled =
    raw.enabled === undefined ? true : coerceBoolean(raw.enabled, "enabled");
  return { number, capacity, status, enabled };
}

export function validateUpdateTable(body: unknown): UpdateTableInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  const result: UpdateTableInput = {};
  if (raw.number !== undefined) {
    result.number = coercePositiveInt(raw.number, "number", false);
  }
  if (raw.capacity !== undefined) {
    result.capacity = coercePositiveInt(raw.capacity, "capacity", false);
  }
  if (raw.status !== undefined) {
    result.status = coerceStatus(raw.status, false);
  }
  if (raw.enabled !== undefined) {
    result.enabled = coerceBoolean(raw.enabled, "enabled");
  }
  return result;
}

/** Fast-path enable/disable for the toggle on the Tables page. */
export function validateTableEnabled(body: unknown): { enabled: boolean } {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  if (raw.enabled === undefined) {
    throw new ValidationError("enabled is required and must be a boolean");
  }
  return { enabled: coerceBoolean(raw.enabled, "enabled") };
}

/** For the inline status quick-change buttons on the Tables page. */
export function validateTableStatus(body: unknown): { status: TableStatus } {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  if (raw.status === undefined) {
    throw new ValidationError("status is required");
  }
  return { status: coerceStatus(raw.status, true) };
}
