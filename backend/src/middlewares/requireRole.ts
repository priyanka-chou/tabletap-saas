import type { NextFunction, Request, Response } from "express";

import { AppError } from "../error/AppError.js";
import type { RoleKey } from "../types/auth-user.js";

/**
 * Role authorization middleware (Phase 17). Must run AFTER
 * `authenticate` (which attaches `req.principal`).
 *
 * Deny by default:
 *  - No principal → 401 (authentication required).
 *  - Owner principals always pass: the restaurant owner retains full
 *    permissions over their own restaurant (listing "OWNER" in the
 *    allowed roles is therefore redundant but harmless/self-documenting).
 *  - Staff principals pass only when their canonical staffRole is in the
 *    allowed list; otherwise 403.
 *
 * This is the backend enforcement layer — frontend hiding is UX only.
 */
export function requireRole(...allowed: RoleKey[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const principal = req.principal;
    if (!principal) {
      next(new AppError("Authentication required", 401));
      return;
    }
    if (principal.kind === "owner") {
      next();
      return;
    }
    if (principal.staffRole && allowed.includes(principal.staffRole)) {
      next();
      return;
    }
    next(
      new AppError("You do not have permission to perform this action", 403),
    );
  };
}
