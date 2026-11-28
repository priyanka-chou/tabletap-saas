import { ValidationError } from "../middlewares/error.middleware.js";

/**
 * Validation for the Staff module.
 *
 * Staff are scoped to a restaurant. The email is unique per restaurant
 * (enforced by the DB unique constraint [restaurantId, email]), so the
 * validator only checks shape; the service layer lets the DB enforce
 * uniqueness and the global error middleware maps P2002 → 409.
 */

export const STAFF_ROLES = [
  "Manager",
  "Waiter",
  "Kitchen Staff",
  "Cashier",
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const STAFF_STATUSES = ["Active", "Inactive"] as const;
export type StaffStatus = (typeof STAFF_STATUSES)[number];

export interface CreateStaffInput {
  name: string;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  phone?: string;
}

export interface UpdateStaffInput {
  name?: string;
  email?: string;
  role?: StaffRole;
  status?: StaffStatus;
  phone?: string;
}

function coerceNonEmptyString(raw: unknown, field: string, required: boolean): string {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError(`${field} is required and must be a non-empty string`);
    }
    throw new ValidationError(`${field} must be a string when provided`);
  }
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new ValidationError(`${field} must be a non-empty string`);
  }
  return raw.trim();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function coerceEmail(raw: unknown, field: string, required: boolean): string {
  const value = coerceNonEmptyString(raw, field, required);
  if (!EMAIL_RE.test(value)) {
    throw new ValidationError(`${field} must be a valid email address`);
  }
  return value;
}

function coerceRole(raw: unknown, required: boolean): StaffRole {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError("role is required and must be one of: " + STAFF_ROLES.join(", "));
    }
    throw new ValidationError("role must be one of: " + STAFF_ROLES.join(", "));
  }
  if (typeof raw !== "string" || !(STAFF_ROLES as unknown as string[]).includes(raw)) {
    throw new ValidationError("role must be one of: " + STAFF_ROLES.join(", "));
  }
  return raw as StaffRole;
}

function coerceStatus(raw: unknown, required: boolean): StaffStatus {
  if (raw === undefined) {
    if (required) {
      throw new ValidationError("status is required and must be one of: " + STAFF_STATUSES.join(", "));
    }
    return "Active";
  }
  if (typeof raw !== "string" || !(STAFF_STATUSES as unknown as string[]).includes(raw)) {
    throw new ValidationError("status must be one of: " + STAFF_STATUSES.join(", "));
  }
  return raw as StaffStatus;
}

export function validateCreateStaff(body: unknown): CreateStaffInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  const name = coerceNonEmptyString(raw.name, "name", true);
  const email = coerceEmail(raw.email, "email", true);
  const role = coerceRole(raw.role, true);
  const status = coerceStatus(raw.status, false);
  const phone =
    typeof raw.phone === "string" && raw.phone.trim() !== ""
      ? raw.phone.trim()
      : undefined;
  return { name, email, role, status, phone };
}

export function validateUpdateStaff(body: unknown): UpdateStaffInput {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  const result: UpdateStaffInput = {};
  if (raw.name !== undefined) {
    result.name = coerceNonEmptyString(raw.name, "name", false);
  }
  if (raw.email !== undefined) {
    result.email = coerceEmail(raw.email, "email", false);
  }
  if (raw.role !== undefined) {
    result.role = coerceRole(raw.role, false);
  }
  if (raw.status !== undefined) {
    result.status = coerceStatus(raw.status, false);
  }
  if (raw.phone !== undefined) {
    if (raw.phone === null) {
      result.phone = undefined; // explicit clear
    } else {
      result.phone =
        typeof raw.phone === "string" && raw.phone.trim() !== ""
          ? raw.phone.trim()
          : undefined;
    }
  }
  return result;
}

/** For the inline Active/Inactive toggle on the Staff page. */
export function validateStaffStatus(body: unknown): { status: StaffStatus } {
  if (body === null || typeof body !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  if (raw.status === undefined) {
    throw new ValidationError("status is required");
  }
  return { status: coerceStatus(raw.status, true) };
}
