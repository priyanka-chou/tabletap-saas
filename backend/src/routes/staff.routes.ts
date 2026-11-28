import { Router } from "express";

import {
  getStaffHandler,
  createStaffHandler,
  updateStaffHandler,
  toggleStaffStatusHandler,
  deleteStaffHandler,
} from "../controllers/staff.controller.js";
import { authenticate } from "../middlewares/authenticate.js";

const router = Router();

// GET /api/staff
router.get("/", authenticate, getStaffHandler);

// POST /api/staff
router.post("/", authenticate, createStaffHandler);

// PATCH /api/staff/:id
router.patch("/:id", authenticate, updateStaffHandler);

// PATCH /api/staff/:id/status
router.patch("/:id/status", authenticate, toggleStaffStatusHandler);

// DELETE /api/staff/:id
router.delete("/:id", authenticate, deleteStaffHandler);

export default router;
