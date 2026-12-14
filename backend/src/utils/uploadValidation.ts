import fs from "node:fs";
import path from "node:path";

/**
 * Menu-image upload validation.
 *
 * The previous filter trusted the client-supplied MIME type alone
 * (`mimetype.startsWith("image/")`) and preserved whatever extension the
 * client sent, so a file named `evil.html` or `evil.svg` with a spoofed
 * `image/png` MIME type was stored under `/uploads` and served back by
 * `express.static` with a script-capable content type — a stored-XSS /
 * content-injection hole.
 *
 * Defence in depth applied here:
 *  1. Extension allowlist paired with the expected MIME type
 *     (jpg/png/webp/gif only — SVG is excluded because it is XML that can
 *     carry `<script>`; the frontend picker already only offers these).
 *  2. The stored filename always uses the canonical validated extension,
 *     never the raw client extension.
 *  3. Magic-byte verification of the stored file's leading bytes against
 *     the claimed type, so renamed non-image content is rejected even if
 *     its name/MIME were spoofed to match.
 */

export const ALLOWED_IMAGE_TYPES: Record<string, string[]> = {
  ".jpg": ["image/jpeg", "image/jpg"],
  ".jpeg": ["image/jpeg", "image/jpg"],
  ".png": ["image/png"],
  ".webp": ["image/webp"],
  ".gif": ["image/gif"],
};

/** Canonical stored extension for each allowed client extension. */
const CANONICAL_EXTENSIONS: Record<string, string> = {
  ".jpg": ".jpg",
  ".jpeg": ".jpg",
  ".png": ".png",
  ".webp": ".webp",
  ".gif": ".gif",
};

/**
 * Check an upload's claimed name/MIME pair against the allowlist.
 * Returns the canonical extension to store the file under, or null.
 */
export function validatedImageExtension(
  originalName: string,
  mimeType: string,
): string | null {
  const ext = path.extname(originalName ?? "").toLowerCase();
  const allowedMimes = ALLOWED_IMAGE_TYPES[ext];
  if (!allowedMimes) return null;
  if (!allowedMimes.includes((mimeType ?? "").toLowerCase())) return null;
  return CANONICAL_EXTENSIONS[ext] ?? null;
}

/** Detect the real image type from leading bytes, or null if none match. */
export function detectImageType(
  head: Buffer,
): "jpeg" | "png" | "gif" | "webp" | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return "jpeg";
  }
  if (
    head.length >= 8 &&
    head[0] === 0x89 &&
    head[1] === 0x50 &&
    head[2] === 0x4e &&
    head[3] === 0x47 &&
    head[4] === 0x0d &&
    head[5] === 0x0a &&
    head[6] === 0x1a &&
    head[7] === 0x0a
  ) {
    return "png";
  }
  if (
    head.length >= 6 &&
    head.toString("ascii", 0, 6).match(/^GIF8[79]a$/) !== null
  ) {
    return "gif";
  }
  if (
    head.length >= 12 &&
    head.toString("ascii", 0, 4) === "RIFF" &&
    head.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

const EXT_TO_TYPE: Record<string, "jpeg" | "png" | "gif" | "webp"> = {
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".png": "png",
  ".webp": "webp",
  ".gif": "gif",
};

/**
 * Verify a stored upload's magic bytes match its canonical extension.
 * Returns false for unreadable/empty files or any mismatch.
 */
export function hasValidImageSignature(
  filePath: string,
  canonicalExt: string,
): boolean {
  const expected = EXT_TO_TYPE[canonicalExt.toLowerCase()];
  if (!expected) return false;
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, "r");
    const head = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, head, 0, 12, 0);
    return detectImageType(head.subarray(0, bytesRead)) === expected;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* already closed */
      }
    }
  }
}
