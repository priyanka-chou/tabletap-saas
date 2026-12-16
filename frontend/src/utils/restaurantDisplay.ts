/**
 * Pure display helpers for restaurant branding (Phase 20).
 *
 * Kept free of React/DOM so they can be unit-tested directly in Node.
 */

export type RestaurantLogoSize = "sm" | "md" | "lg";

const envApiUrl =
  (import.meta.env && import.meta.env.VITE_API_URL) || "http://localhost:3001";

// Uploads are served from the backend origin (VITE_API_URL with any
// trailing /api stripped) — same rule as the customer menu's image
// resolver.
export const UPLOADS_BASE = envApiUrl.replace(/\/api\/?$/, "");

export const SIZE_CLASSES: Record<RestaurantLogoSize, string> = {
  sm: "h-9 w-9",
  md: "h-11 w-11",
  lg: "h-14 w-14",
};

/**
 * Resolve a logo URL to something the browser can load.
 * Absolute http(s), blob: and data: URLs pass through unchanged;
 * application-owned "/uploads/..." paths are served from the API origin.
 */
export const resolveLogoSrc = (
  url: string,
  uploadsBase: string = UPLOADS_BASE,
): string => {
  if (
    /^https?:\/\//i.test(url) ||
    url.startsWith("blob:") ||
    url.startsWith("data:")
  ) {
    return url;
  }
  if (url.startsWith("/uploads/")) {
    return `${uploadsBase}${url}`;
  }
  return url;
};

/** Initials of the restaurant name (first letter of first + last word). */
export const initialsOf = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0].charAt(0).toUpperCase();
  const last =
    parts.length > 1
      ? parts[parts.length - 1].charAt(0).toUpperCase()
      : first;
  return first + last;
};

/**
 * Customer-facing open status label (Phase 18 server-evaluated state).
 * Shown as "Closed" only when the server explicitly says false.
 */
export const openStatusLabel = (
  isOpenNow?: boolean,
): "Open" | "Closed" => (isOpenNow === false ? "Closed" : "Open");
