import type { NextFunction, Request, Response } from "express";

import { AppError } from "../error/AppError.js";

/**
 * Owner authorization middleware. Must run AFTER `authenticate` (which
 * attaches `req.principal`).
 *
 * Deny by default:
 *  - No principal → 401 (authentication required).
 *  - Owner principals pass: the restaurant owner retains full permissions
 *    over their own restaurant.
 *
 * This is the backend enforcement layer; the frontend is UX only.
 */
export function requireRole() {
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
    next(
      new AppError("You do not have permission to perform this action", 403),
    );
  };
}
