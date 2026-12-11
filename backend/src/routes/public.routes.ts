import { Router } from "express";

import {
  getPublicMenuHandler,
  getPublicMenuByQrHandler,
  createPublicOrderByQrHandler,
  trackPublicOrderHandler,
  cancelPublicOrderHandler,
  cancelPublicOrderItemHandler,
} from "../controllers/public.controller.js";

const router = Router();

/**
 * Public routes — no authentication. These are the customer-facing surface
 * (a diner scanning a QR code that points at
 * /customer/menu?slug=<slug>&token=<qrToken>).
 */

// GET /api/public/menu/:slug — slug-based menu fetch (backward compatible).
router.get("/menu/:slug", getPublicMenuHandler);

// GET /api/public/qr/:qrToken/menu — menu + table resolved from the QR token.
router.get("/qr/:qrToken/menu", getPublicMenuByQrHandler);

// POST /api/public/qr/:qrToken/orders — place an order for the table whose
// QR token was scanned. The restaurant + table come from the token.
router.post("/qr/:qrToken/orders", createPublicOrderByQrHandler);

// POST /api/public/orders/track — login-free order tracking by customer
// tracking token (body: { token }). The token is the sole credential.
router.post("/orders/track", trackPublicOrderHandler);

// POST /api/public/orders/cancel — customer cancels their own order by
// tracking token (body: { token }); only allowed while status is "New".
router.post("/orders/cancel", cancelPublicOrderHandler);

// POST /api/public/orders/cancel-item — customer cancels one line item of
// their order by tracking token (body: { token, itemId }).
router.post("/orders/cancel-item", cancelPublicOrderItemHandler);

export default router;
