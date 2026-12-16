import multer from "multer";
import path from "path";
import fs from "fs";
import { randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

import { validatedImageExtension, hasValidImageSignature } from "../utils/uploadValidation.js";

/**
 * Hardened image upload pipeline (Phase 12), extracted so it can be
 * reused by the menu-image routes and the Phase 20 restaurant-logo
 * routes without duplicating the security-critical configuration.
 *
 * Security properties (unchanged from the original Phase 12 pipeline):
 *  - Only JPG/PNG/WebP/GIF pass the extension allowlist paired with the
 *    claimed MIME type (SVG is excluded).
 *  - The stored filename always uses the canonical validated extension,
 *    never the raw client extension; the client-supplied name is only
 *    used as a sanitized base for the random filename.
 *  - multer enforces a 5 MB cap and a single file.
 *  - After storage, the file's magic bytes are verified against its
 *    canonical extension; a mismatch deletes the file and rejects.
 */

// Upload folder setup. Reused from the original scaffold: multer writes
// to process.cwd()/uploads with a 5 MB cap and an image-only filter.
// The app mounts /uploads via express.static at the server root, so the
// resulting file is fetchable at /uploads/<file>.
const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    // Canonical validated extension only — never the raw client
    // extension, so a spoofed name cannot control the served content
    // type.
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
    // Extension + MIME pair must match the allowlist (jpg/png/webp/gif).
    if (validatedImageExtension(file.originalname, file.mimetype) === null) {
      cb(new Error("Only image files are allowed"));
      return;
    }
    cb(null, true);
  },
});

/**
 * Post-upload magic-byte check: the stored file's leading bytes must
 * match its canonical extension. Renamed non-image content is deleted
 * and rejected with the same client-error message the fileFilter uses,
 * so the global error handler maps it to 400.
 */
export function verifyUploadedImageSignature(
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
      /* best effort */
    }
    next(new Error("Only image files are allowed"));
    return;
  }
  next();
}

export { upload, uploadDir };
