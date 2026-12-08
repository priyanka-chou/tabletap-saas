
import { Router } from "express";

import {
  getNotificationsHandler,
  getUnreadCountHandler,
  markNotificationReadHandler,
  markAllNotificationsReadHandler,
} from "../controllers/notifications.controller.js";

import { authenticate } from "../middlewares/authenticate.js";

const router = Router();

// GET /api/notifications
router.get("/", authenticate, getNotificationsHandler);

// GET /api/notifications/unread-count
router.get("/unread-count", authenticate, getUnreadCountHandler);

// PATCH /api/notifications/read-all
router.patch("/read-all", authenticate, markAllNotificationsReadHandler);

// PATCH /api/notifications/:id/read
router.patch("/:id/read", authenticate, markNotificationReadHandler);

export default router;
