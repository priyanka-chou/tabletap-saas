import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { randomBytes } from "node:crypto";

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
  hasValidImageSignature,
  validatedImageExtension,
} from "../utils/uploadValidation.js";

const router = Router();

// ── Upload folder setup ───────────────────────────────────────────────────
// Reused from the original scaffold: multer writes to process.cwd()/uploads
// with a 5 MB cap and an image-only filter. The app.ts static mount
// (/uploads → express.static) makes the resulting file fetchable.
const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    // Canonical validated extension only — never the raw client extension,
    // so a spoofed name cannot control the served content type. The
    // fileFilter below has already rejected non-allowlisted pairs; the
    // ".jpg" fallback is unreachable in practice.
    const ext =
      validatedImageExtension(file.originalname, file.mimetype) ?? ".jpg";
    const clientExt = path.extname(file.originalname).toLowerCase();
    const safeBase =
      path
        .basename(file.originalname, clientExt)
        .replace(/[^a-zA-Z0-9_-]/g, "-")
        .slice(0, 40) || "image";
    const random = randomBytes(6).toString("hex");
    cb(null, `${Date.now()}-${random}-${safeBase}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }, // 5 MB, single image
  fileFilter: (_req, file, cb) => {
    // Extension ↔ MIME pair must match the allowlist (jpg/png/webp/gif).
    // Trusting the client MIME alone (the previous `image/*` prefix check)
    // let `.html`/`.svg` files through with a spoofed image MIME type.
    if (validatedImageExtension(file.originalname, file.mimetype) === null) {
      cb(new Error("Only image files are allowed"));
      return;
    }
    cb(null, true);
  },
});

/**
 * Post-upload magic-byte check: the stored file's leading bytes must match
 * its canonical extension. Renamed non-image content (e.g. HTML saved as
 * `.png`) is deleted and rejected with the same client-error message the
 * fileFilter uses, so the global error handler maps it to 400.
 */
function verifyUploadedImageSignature(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const file = (req as { file?: { path?: string; filename?: string } }).file;
  if (!file?.path) {
    next();
    return;
  }
  const ext = path.extname(file.filename ?? file.path).toLowerCase();
  if (!hasValidImageSignature(file.path, ext)) {
    try {
      fs.unlinkSync(file.path);
    } catch {
      /* best effort — multer's file is a temp artifact at this point */
    }
    next(new Error("Only image files are allowed"));
    return;
  }
  next();
}

// ── Routes ────────────────────────────────────────────────────────────────
//
// Every route is guarded by `authenticate`. The controller resolves the
// caller's restaurant from req.user.id via restaurantRepository, so
// restaurantId is never trusted from the request body.

// ── Dynamic categories (Phase 19) ─────────────────────────────────────────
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
  upload.single("image"),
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
  upload.single("image"),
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
