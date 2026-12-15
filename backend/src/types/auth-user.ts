import type { Role } from "../generated/prisma/client.js";

/**
 * Shape of `req.user` after passing through the authenticate middleware.
 * Mirrors the JWT claims produced by generateToken in the login flow:
 * { id, name, email, role, kind?, tv? }.
 *
 * For STAFF principals, `id` is the Staff record id (NOT a User id) —
 * code must use `req.principal` for tenant resolution and permissions,
 * never `req.user.id` as an owner lookup key.
 */
export interface AuthUser {
  id: string;
  name?: string;
  email: string;
  role: Role;
}

/** Canonical authorization roles checked by `requireRole` (Phase 17). */
export type RoleKey = "OWNER" | "MANAGER" | "WAITER" | "KITCHEN" | "CASHIER";

/** Staff-role keys (the OWNER role is the restaurant owner's User). */
export type StaffRoleKey = Exclude<RoleKey, "OWNER">;

/**
 * Map a stored Staff.role display string to its canonical role key.
 * Unknown values fail closed to the least-privileged role (WAITER) —
 * stored values are validated on write, so this is defence in depth.
 */
export function mapStaffRole(storedRole: string): StaffRoleKey {
  switch (storedRole) {
    case "Manager":
      return "MANAGER";
    case "Kitchen Staff":
      return "KITCHEN";
    case "Cashier":
      return "CASHIER";
    case "Waiter":
    default:
      return "WAITER";
  }
}

/**
 * The authenticated principal attached by `authenticate` (Phase 17).
 * `kind` comes from the explicit JWT `kind` claim — never inferred from
 * the presence/absence of other fields. `restaurantId` is always resolved
 * server-side from the database record (owner lookup or Staff row);
 * it is null only for an owner with no restaurant yet (mid-signup) or
 * the super admin before fallback resolution.
 */
export interface AuthPrincipal {
  kind: "owner" | "staff";
  /** User id for owners, Staff id for staff. */
  id: string;
  email: string;
  name?: string;
  restaurantId: string | null;
  /** Canonical staff role; present only for staff principals. */
  staffRole?: StaffRoleKey;
}
