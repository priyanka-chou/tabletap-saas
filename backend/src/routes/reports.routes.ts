import { Router } from "express";

import { getReportsHandler } from "../controllers/reports.controller.js";
import { authenticate } from "../middlewares/authenticate.js";

const router = Router();

// GET /api/reports?range=|from=|to=
router.get("/", authenticate, getReportsHandler);

export default router;
