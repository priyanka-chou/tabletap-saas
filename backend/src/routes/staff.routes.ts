import { Router } from "express";

import {
  getStaffHandler,
  createStaffHandler,
  updateStaffHandler,
  toggleStaffStatusHandler,
  setStaffPasswordHandler,
  deleteStaffHandler,
} from "../controllers/staff.controller.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requireRole } from "../middlewares/requireRole.js";

const router = Router();

// Phase 17 RBAC: staff management is OWNER-only. No staff principal —
// not even a Manager — may list, create, edit, credential, or delete
// staff records (prevents privilege escalation).
const ownerOnly = requireRole("OWNER");

// GET /api/staff
router.get("/", authenticate, ownerOnly, getStaffHandler);

// POST /api/staff
router.post("/", authenticate, ownerOnly, createStaffHandler);

// PATCH /api/staff/:id
router.patch("/:id", authenticate, ownerOnly, updateStaffHandler);

// PATCH /api/staff/:id/status
router.patch("/:id/status", authenticate, ownerOnly, toggleStaffStatusHandler);

// POST /api/staff/:id/password — owner-initiated set/reset (revokes sessions)
router.post("/:id/password", authenticate, ownerOnly, setStaffPasswordHandler);

// DELETE /api/staff/:id
router.delete("/:id", authenticate, ownerOnly, deleteStaffHandler);

export default router;
