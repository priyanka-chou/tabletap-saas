import { Router } from "express";

import {
  getMenuItemsHandler,
  createMenuItemHandler,
  updateMenuItemHandler,
  deleteMenuItemHandler,
  toggleMenuItemAvailabilityHandler,
} from "../controllers/menu.controller.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requireRole } from "../middlewares/requireRole.js";
import {
  createMenuCategoryHandler,
  deleteMenuCategoryHandler,
  listMenuCategoriesHandler,
  reorderMenuCategoriesHandler,
  updateMenuCategoryHandler,
} from "../controllers/menuCategories.controller.js";
import {
  upload as imageUpload,
  verifyUploadedImageSignature,
} from "../middlewares/imageUpload.js";

const router = Router();

// The hardened multer pipeline (storage, 5 MB / single-file limits, image
// allowlist, post-upload magic-byte verification) is shared with the
// Phase 20 restaurant-logo routes via ../middlewares/imageUpload.js.

// Every route is guarded by `authenticate`. The controller resolves the
// caller's restaurant from req.user.id via restaurantRepository, so
// restaurantId is never trusted from the request body.

// Dynamic categories (Phase 19)
// Registered before the item routes; literal segments (categories,
// categories/reorder) never collide with /:id item routes.
const categoryManageRoles = requireRole("OWNER", "MANAGER");

// GET /api/menu/categories — any authenticated principal of the restaurant
router.get("/categories", authenticate, listMenuCategoriesHandler);

// POST /api/menu/categories/reorder — must precede PATCH/DELETE /categories/:id
router.post(
  "/categories/reorder",
  authenticate,
  categoryManageRoles,
  reorderMenuCategoriesHandler,
);

// POST /api/menu/categories
router.post(
  "/categories",
  authenticate,
  categoryManageRoles,
  createMenuCategoryHandler,
);

// PATCH /api/menu/categories/:id
router.patch(
  "/categories/:id",
  authenticate,
  categoryManageRoles,
  updateMenuCategoryHandler,
);

// DELETE /api/menu/categories/:id
router.delete(
  "/categories/:id",
  authenticate,
  categoryManageRoles,
  deleteMenuCategoryHandler,
);

// GET /api/menu
router.get("/", authenticate, getMenuItemsHandler);

// POST /api/menu (multipart/form-data with optional "image" file)
router.post(
  "/",
  authenticate,
  requireRole("OWNER", "MANAGER"),
  imageUpload.single("image"),
  verifyUploadedImageSignature,
  createMenuItemHandler,
);

// PATCH /api/menu/:id — generic update (supports both JSON and multipart;
// a multipart body with an "image" part replaces the item's imageUrl with
// the freshly-uploaded file's path).
router.patch(
  "/:id",
  authenticate,
  requireRole("OWNER", "MANAGER"),
  imageUpload.single("image"),
  verifyUploadedImageSignature,
  updateMenuItemHandler,
);

// DELETE /api/menu/:id
router.delete("/:id", authenticate, requireRole("OWNER", "MANAGER"), deleteMenuItemHandler);

// PATCH /api/menu/:id/availability — inline "Available" switch in MenuPage.
// No multer needed: the body is a small JSON `{ available: boolean }`.
router.patch(
  "/:id/availability",
  authenticate,
  requireRole("OWNER", "MANAGER"),
  toggleMenuItemAvailabilityHandler,
);

export default router;
