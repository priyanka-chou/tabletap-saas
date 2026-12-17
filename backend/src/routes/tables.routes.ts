import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import {
  getTablesHandler,
  createTableHandler,
  updateTableHandler,
  updateTableStatusHandler,
  regenerateTableQrHandler,
  deleteTableHandler,
} from "../controllers/tables.controller.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requireRole } from "../middlewares/requireRole.js";

const router = Router();

/**
 * Build an Express validation middleware from a pure validate function.
 * The factory runs the validator, rewrites `req.body` with the normalised
 * result, and forwards any thrown error to the global error middleware.
 */
function validateRequest<Input, Output>(
  fn: (body: unknown) => Output,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, _res, next) => {
    try {
      (req as { body: Input }).body = fn(req.body) as unknown as Input;
      next();
    } catch (error) {
      next(error);
    }
  };
}

// Tables are OWNER-only: every table route requires the owner principal.
const ownerOnly = requireRole();

// GET /api/tables
router.get("/", authenticate, ownerOnly, getTablesHandler);

// POST /api/tables
router.post("/", authenticate, ownerOnly, createTableHandler);

// PATCH /api/tables/:id
router.patch("/:id", authenticate, ownerOnly, updateTableHandler);

// PATCH /api/tables/:id/status
router.patch("/:id/status", authenticate, ownerOnly, updateTableStatusHandler);

// POST /api/tables/:id/regenerate-qr
router.post("/:id/regenerate-qr", authenticate, ownerOnly, regenerateTableQrHandler);

// DELETE /api/tables/:id
router.delete("/:id", authenticate, ownerOnly, deleteTableHandler);

export default router;
