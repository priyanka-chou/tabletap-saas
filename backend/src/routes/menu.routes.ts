import { Router, type Request, type Response } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";

import {
  getMenuItemsHandler,
  createMenuItemHandler,
  updateMenuItemHandler,
  deleteMenuItemHandler,
  toggleMenuItemAvailabilityHandler,
} from "../controllers/menu.controller.js";
import { authenticate } from "../middlewares/authenticate.js";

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
    const ext = path.extname(file.originalname).toLowerCase() || ".jpg";
    const safeBase = path
      .basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]/g, "-")
      .slice(0, 40);
    cb(null, `${Date.now()}-${safeBase}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      cb(new Error("Only image files are allowed"));
      return;
    }
    cb(null, true);
  },
});

// ── Routes ────────────────────────────────────────────────────────────────
//
// Every route is guarded by `authenticate`. The controller resolves the
// caller's restaurant from req.user.id via restaurantRepository, so
// restaurantId is never trusted from the request body.

// GET /api/menu
router.get("/", authenticate, getMenuItemsHandler);

// POST /api/menu (multipart/form-data with optional "image" file)
router.post(
  "/",
  authenticate,
  upload.single("image"),
  createMenuItemHandler,
);

// PATCH /api/menu/:id — generic update (supports both JSON and multipart;
// a multipart body with an "image" part replaces the item's imageUrl with
// the freshly-uploaded file's path).
router.patch(
  "/:id",
  authenticate,
  upload.single("image"),
  updateMenuItemHandler,
);

// DELETE /api/menu/:id
router.delete("/:id", authenticate, deleteMenuItemHandler);

// PATCH /api/menu/:id/availability — inline "Available" switch in MenuPage.
// No multer needed: the body is a small JSON `{ available: boolean }`.
router.patch(
  "/:id/availability",
  authenticate,
  toggleMenuItemAvailabilityHandler,
);

export default router;
