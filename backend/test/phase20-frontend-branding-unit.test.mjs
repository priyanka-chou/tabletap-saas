import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * PHASE 20 frontend branding unit tests (isolated, no browser):
 *  - initials fallback logic used by RestaurantLogo
 *  - logo URL resolution for app-owned /uploads paths vs absolute URLs
 *  - customer Open/Closed label from the Phase 18 isOpenNow value
 *  - component wiring smoke checks (broken-image fallback, no hard-coded
 *    "Open" in CustomerMenu, description passed to the customer header)
 *
 * The pure helpers live in frontend/src/utils/restaurantDisplay.ts and are
 * imported directly via Node's TypeScript type stripping.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

const { initialsOf, resolveLogoSrc, openStatusLabel } = await import(
  "../../frontend/src/utils/restaurantDisplay.ts"
);

test("RestaurantLogo initials: first + last word initials, single-word doubles first", () => {
  assert.equal(initialsOf("Bella Napoli"), "BN");
  assert.equal(initialsOf("The Golden Spoon"), "TS");
  assert.equal(initialsOf("Cafe"), "CC");
  assert.equal(initialsOf("  bella   napoli  "), "BN");
  assert.equal(initialsOf(""), "?");
  assert.equal(initialsOf("   "), "?");
});

test("RestaurantLogo URL resolution: /uploads served from API origin, absolute/unsafe schemes unchanged", () => {
  assert.equal(
    resolveLogoSrc("/uploads/abc.png", "http://localhost:3001"),
    "http://localhost:3001/uploads/abc.png",
  );
  assert.equal(
    resolveLogoSrc("/uploads/abc.png", "https://api.tabletap.test"),
    "https://api.tabletap.test/uploads/abc.png",
  );
  assert.equal(
    resolveLogoSrc("https://cdn.example.com/logo.png", "http://localhost:3001"),
    "https://cdn.example.com/logo.png",
  );
  assert.equal(
    resolveLogoSrc("http://cdn.example.com/logo.png", "http://localhost:3001"),
    "http://cdn.example.com/logo.png",
  );
  // Local preview URLs used by ProfilePage's blob preview.
  assert.equal(
    resolveLogoSrc("blob:http://localhost:5173/1234", "http://localhost:3001"),
    "blob:http://localhost:5173/1234",
  );
  // Not rewritten unless it is an app-owned /uploads/ path.
  assert.equal(
    resolveLogoSrc("uploads/abc.png", "http://localhost:3001"),
    "uploads/abc.png",
  );
});

test("Customer header open status: explicit false renders Closed, true/undefined render Open", () => {
  assert.equal(openStatusLabel(false), "Closed");
  assert.equal(openStatusLabel(true), "Open");
  assert.equal(openStatusLabel(undefined), "Open");
});

test("component wiring: broken-image fallback, isOpenNow and description are wired", () => {
  const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

  const logo = read("frontend/src/components/Restaurant/RestaurantLogo.tsx");
  assert.match(logo, /onError=/, "RestaurantLogo must handle broken images");
  assert.match(logo, /restaurant-logo-initials/, "RestaurantLogo must render initials fallback");
  assert.match(logo, /resolveLogoSrc\(logoUrl\)/, "RestaurantLogo must resolve /uploads URLs");

  const header = read("frontend/src/components/Customer/RestaurantHeader.tsx");
  assert.match(header, /openStatusLabel\(isOpenNow\)/, "RestaurantHeader must render live open status");
  assert.match(header, /description/, "RestaurantHeader must accept/display description");
  assert.match(header, /<RestaurantLogo/, "RestaurantHeader must reuse RestaurantLogo");

  const menu = read("frontend/src/pages/CustomerMenu.tsx");
  assert.match(menu, /isOpenNow=\{restaurant\?\.isOpenNow \?\? true\}/, "CustomerMenu must pass server isOpenNow");
  assert.match(menu, /description=\{restaurant\?\.description \?\? null\}/, "CustomerMenu must pass description");
  assert.doesNotMatch(menu, />\s*Open\s*</, "CustomerMenu must not hard-code the Open label");

  const profile = read("frontend/src/pages/ProfilePage.tsx");
  assert.match(profile, /uploadRestaurantLogo/, "ProfilePage must wire logo upload");
  assert.match(profile, /removeRestaurantLogo/, "ProfilePage must wire logo removal");
  assert.match(profile, /<RestaurantLogo/, "ProfilePage must preview via RestaurantLogo");
  assert.match(profile, /description/, "ProfilePage must edit the description");
  assert.match(
    profile,
    /applyRestaurantUpdate\?\.\(updated\)/,
    "ProfilePage must push the API response into shared auth state (no reload)",
  );

  const navbar = read("frontend/src/components/Restaurant/Header.tsx");
  assert.match(
    navbar,
    /user\?\.restaurant\?\.logoUrl/,
    "navbar avatar must read the shared restaurant logoUrl",
  );
  assert.match(navbar, /initialOnly/, "avatar must fall back to the restaurant initial");
  assert.equal(
    (navbar.match(/<RestaurantLogo/g) ?? []).length,
    1,
    "only the right-side avatar may render a logo",
  );

  const authUser = read("frontend/src/hooks/useAuthUser.ts");
  assert.match(
    authUser,
    /applyRestaurantUpdate/,
    "shared auth state must expose a direct restaurant patch",
  );
});
