import { Router } from "express";

import { getReportsHandler } from "../controllers/reports.controller.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requireRole } from "../middlewares/requireRole.js";

const router = Router();

// GET /api/reports?range=|from=|to=
router.get("/", authenticate, requireRole("OWNER", "MANAGER"), getReportsHandler);

export default router;
