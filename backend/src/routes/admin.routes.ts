import { Router } from "express";

import {
  listRestaurantsAdminHandler,
  getRestaurantAdminHandler,
  setRestaurantStatusHandler,
  listSubscriptionsAdminHandler,
  getPlatformActivityHandler,
} from "../controllers/admin.controller.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requireSuperAdmin } from "../middlewares/requireSuperAdmin.js";

/**
 * Admin routes — every endpoint requires the super admin (ADMIN_EMAIL).
 *
 * The chain is `authenticate` → `requireSuperAdmin`:
 *   - `authenticate` verifies the JWT (signature, claims) and re-checks
 *     the caller's own restaurant status (suspension gate).
 *   - `requireSuperAdmin` then verifies the JWT's email claim matches
 *     `process.env.ADMIN_EMAIL`; any other user gets a 403.
 *
 * The super admin is *not* a user row in the `users` table — they are
 * the operator of the platform, identified by a single env-controlled
 * email address (usually the same email the operator uses for their own
 * restaurant's OWNER account). This keeps the admin surface as small as
 * possible: no second role in the DB, no admin password to manage.
 */
const router = Router();

// All admin routes must be authenticated AND be the configured super admin.
router.use(authenticate, requireSuperAdmin);

// GET /api/admin/restaurants
router.get("/restaurants", listRestaurantsAdminHandler);

// GET /api/admin/restaurants/:id
router.get("/restaurants/:id", getRestaurantAdminHandler);

// PATCH /api/admin/restaurants/:id/status  body: { status: "Active" | "Suspended" }
router.patch("/restaurants/:id/status", setRestaurantStatusHandler);

// GET /api/admin/subscriptions
router.get("/subscriptions", listSubscriptionsAdminHandler);

// GET /api/admin/activity
router.get("/activity", getPlatformActivityHandler);

export default router;
