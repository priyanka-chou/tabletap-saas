import type { Role } from "../generated/prisma/client.js";

/**
 * Shape of `req.user` after passing through the authenticate middleware.
 * Mirrors the JWT claims produced by generateToken in the login flow:
 * { id, name, email, role }.
 */
export interface AuthUser {
  id: string;
  name?: string;
  email: string;
  role: Role;
}
