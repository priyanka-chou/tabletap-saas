import type { Role } from "../generated/prisma/client.js";

/**
 * Shape of `req.user` after passing through the authenticate middleware.
 * Mirrors the JWT claims produced by generateToken in the login flow:
 * { id, name, email, role, tv? }.
 */
export interface AuthUser {
  id: string;
  name?: string;
  email: string;
  role: Role;
}

/**
 * The authenticated principal attached by `authenticate`.
 * `restaurantId` is resolved server-side from the database record;
 * it is null only for an owner with no restaurant yet (mid-signup) or
 * the super admin before fallback resolution.
 */
export interface AuthPrincipal {
  kind: "owner";
  id: string;
  email: string;
  name?: string;
  restaurantId: string | null;
}
