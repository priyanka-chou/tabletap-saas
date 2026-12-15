import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import {
  getOrdersHandler,
  getOrderHandler,
  createOrderHandler,
  updateOrderStatusHandler,
} from "../controllers/orders.controller.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requireRole } from "../middlewares/requireRole.js";

const router = Router();

// GET /api/orders?status=&limit=
router.get("/", authenticate, getOrdersHandler);

// GET /api/orders/:id
router.get("/:id", authenticate, getOrderHandler);

// POST /api/orders
router.post(
  "/",
  authenticate,
  requireRole("OWNER", "MANAGER", "WAITER", "CASHIER"),
  createOrderHandler,
);

// PATCH /api/orders/:id/status
router.patch("/:id/status", authenticate, updateOrderStatusHandler);

export default router;
