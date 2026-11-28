import { Router } from "express";

import { getDashboardHandler } from "../controllers/dashboard.controller.js";
import { authenticate } from "../middlewares/authenticate.js";

const router = Router();

// GET /api/dashboard
router.get("/", authenticate, getDashboardHandler);

export default router;
