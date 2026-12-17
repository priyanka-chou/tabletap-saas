import { useState } from "react";
import {
  SIZE_CLASSES,
  initialsOf,
  resolveLogoSrc,
  type RestaurantLogoSize,
} from "../../utils/restaurantDisplay";

const SHAPE_CLASSES: Record<"rounded" | "circle", string> = {
  rounded: "rounded-2xl",
  circle: "rounded-full",
};

// ── Types ──────────────────────────────────────────────────────────────

type RestaurantLogoProps = {
  /** Restaurant display name; used for the initials fallback. */
  name: string;
  /** Logo URL (absolute http(s)/blob/data URL or a "/uploads/..." path). */
  logoUrl?: string | null;
  /** Render size. Defaults to "md". */
  size?: RestaurantLogoSize;
  /** Corner style. Defaults to "rounded" (2xl); "circle" for avatars. */
  shape?: "rounded" | "circle";
  /** Fallback shows only the first initial instead of first+last. */
  initialOnly?: boolean;
  className?: string;
};

// ── Component ──────────────────────────────────────────────────────────

/**
 * Shared restaurant logo renderer (Phase 20).
 *
 * Shows the restaurant logo when available; falls back to the
 * restaurant-name initials when there is no logo or the image fails to
 * load (broken URL / offline). Single implementation reused by the
 * dashboard Header, the Sidebar branding area and the customer
 * RestaurantHeader, so logo rendering is never duplicated.
 */
const RestaurantLogo = ({
  name,
  logoUrl,
  size = "md",
  shape = "rounded",
  initialOnly = false,
  className = "",
}: RestaurantLogoProps) => {
  // Broken-image fallback: remember which URL failed. If the logo URL
  // changes later (e.g. after uploading a replacement), the new URL gets
  // a fresh chance to render without needing an effect.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  const showLogo = Boolean(logoUrl) && logoUrl !== brokenUrl;

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${SHAPE_CLASSES[shape]} bg-orange-500 text-white shadow-sm shadow-orange-200 ${SIZE_CLASSES[size]} ${className}`}
      data-testid="restaurant-logo"
    >
      {showLogo && logoUrl ? (
        <img
          key={logoUrl}
          src={resolveLogoSrc(logoUrl)}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setBrokenUrl(logoUrl)}
        />
      ) : (
        <span
          className="text-sm font-extrabold"
          data-testid="restaurant-logo-initials"
        >
          {initialOnly
            ? (name || "?").trim().charAt(0).toUpperCase() || "?"
            : initialsOf(name || "?")}
        </span>
      )}
    </span>
  );
};

export default RestaurantLogo;
