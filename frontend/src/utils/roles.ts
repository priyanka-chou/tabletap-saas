import { getStoredToken } from "./authSession";

/**
 * Frontend role hints (Phase 17) — UX ONLY.
 *
 * These are decoded from the stored JWT payload to decide which nav
 * items/buttons to show. They are NOT a security boundary: every
 * protected route is enforced by the backend (`authenticate` +
 * `requireRole`), and a forged hint only ever affects what this browser
 * renders, never what the API accepts.
 */

export type RoleKey = "OWNER" | "MANAGER" | "WAITER" | "KITCHEN" | "CASHIER";

export interface PrincipalHints {
  kind: "owner" | "staff";
  staffRole?: RoleKey;
}

/** Decode the stored JWT's payload claims (no signature check — UX only). */
export function getPrincipalHints(): PrincipalHints | null {
  const token = getStoredToken();
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as {
      kind?: unknown;
      staffRole?: unknown;
    };
    if (payload.kind === "staff") {
      const role = payload.staffRole;
      return {
        kind: "staff",
        staffRole:
          role === "MANAGER" ||
          role === "WAITER" ||
          role === "KITCHEN" ||
          role === "CASHIER"
            ? role
            : "WAITER",
      };
    }
    // Owner tokens (including legacy ones without a kind claim).
    return { kind: "owner" };
  } catch {
    return null;
  }
}

/** True when the current principal may use a feature requiring `allowed`. */
export function roleAllows(
  hints: PrincipalHints | null,
  allowed: RoleKey[],
): boolean {
  if (!hints) return true; // not loaded yet — avoid flicker for owners
  if (hints.kind === "owner") return true;
  return hints.staffRole !== undefined && allowed.includes(hints.staffRole);
}

/**
 * Mirror of the backend per-role order-transition matrix (UX gating for
 * buttons; the service re-checks authoritatively).
 */
export function canTransitionOrder(
  hints: PrincipalHints | null,
  from: string,
  to: string,
): boolean {
  if (!hints || hints.kind === "owner") return true;
  switch (hints.staffRole) {
    case "MANAGER":
      return true;
    case "WAITER":
      return to === "Served" || (to === "Cancelled" && from === "New");
    case "KITCHEN":
      return (
        (from === "New" && to === "Preparing") ||
        (from === "Preparing" && to === "Ready")
      );
    case "CASHIER":
      return from === "Served" && to === "Completed";
    default:
      return false;
  }
}
