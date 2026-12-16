import path from "node:path";
import fs from "node:fs";

const UPLOADS_PREFIX = "/uploads/";

/**
 * Strict validation for a restaurant `logoUrl` string.
 *
 * Allowed values:
 *  - absolute `http://` / `https://` URLs (external branding hosts), or
 *  - application-owned "/uploads/<file>" paths.
 *
 * Rejected: `javascript:`, `data:`, `file:`, protocol-relative ("//host"),
 * arbitrary relative paths, paths with traversal segments, and anything
 * containing control/whitespace characters.
 */
export function isSafeLogoUrl(value: string): boolean {
  const v = value.trim();
  if (v.length === 0) return false;
  if (/[\u0000-\u001f\u007f]/.test(v)) return false;
  if (/^https?:\/\//i.test(v)) return true;
  if (v.startsWith(UPLOADS_PREFIX)) {
    const rest = v.slice(UPLOADS_PREFIX.length);
    return (
      rest.length > 0 &&
      !rest.includes("/") &&
      !rest.includes("\\") &&
      !rest.includes("..")
    );
  }
  return false;
}

/**
 * True only for application-owned "/uploads/<file>" paths — the only logo
 * values whose backing file may be unlinked on replace/remove.
 */
export function isOwnedUploadPath(url: string | null | undefined): url is string {
  if (typeof url !== "string" || !url.startsWith(UPLOADS_PREFIX)) return false;
  const rest = url.slice(UPLOADS_PREFIX.length);
  return (
    rest.length > 0 &&
    !rest.includes("/") &&
    !rest.includes("\\") &&
    !rest.includes("..")
  );
}

/**
 * Resolve an application-owned "/uploads/<file>" URL to the absolute
 * filesystem path, or null for anything else (external URLs, null,
 * arbitrary strings).
 */
export function ownedUploadFilePath(
  url: string | null | undefined,
): string | null {
  if (!isOwnedUploadPath(url)) return null;
  const base = path.join(process.cwd(), "uploads");
  const filePath = path.join(base, url.slice(UPLOADS_PREFIX.length));
  // Defence in depth: never hand back a path outside the uploads dir.
  if (path.resolve(filePath) !== filePath) return null;
  return filePath;
}

/**
 * Best-effort unlink of an application-owned logo file.
 * Never touches external URLs or arbitrary paths.
 */
export function unlinkOwnedUpload(url: string | null | undefined): void {
  const filePath = ownedUploadFilePath(url);
  if (!filePath) return;
  try {
    fs.unlinkSync(filePath);
  } catch {
    /* best effort */
  }
}
