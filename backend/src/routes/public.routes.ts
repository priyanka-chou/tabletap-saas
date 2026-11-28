import { Router } from "express";

import {
  getPublicMenuHandler,
  createPublicOrderHandler,
} from "../controllers/public.controller.js";

const router = Router();

/**
 * Public routes — no authentication. These are the customer-facing surface
 * (a diner scanning a QR code that points at /customer/menu?slug=...).
 */

// GET /api/public/menu/:slug
router.get("/menu/:slug", getPublicMenuHandler);

// POST /api/public/menu/:slug/orders
router.post("/menu/:slug/orders", createPublicOrderHandler);

export default router;
