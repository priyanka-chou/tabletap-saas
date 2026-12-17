import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getMe, type AuthUser } from "../services/authApi";

/**
 * useAuthUser
 *
 * Fetches the current authenticated user via GET /api/auth/me on mount.
 *
 * - On 401 (missing/invalid/expired JWT) the stored token is cleared and
 *   the user is redirected to /login. This complements ProtectedRoute,
 *   which gates the route on token *presence* before the layout renders.
 * - Other errors are swallowed so the dashboard does not crash; the
 *   Header simply keeps its skeleton placeholder.
 *
 * Returns:
 *   user     – the AuthUser record once loaded, null while loading or on error
 *   isLoading – true until the first request settles
 */
export type UseAuthUserResult = {
  user: AuthUser | null;
  isLoading: boolean;
  /** Re-fetches GET /auth/me so layout chrome reflects profile updates. */
  refreshUser: () => Promise<void>;
  /**
   * Applies a restaurant update returned by the API directly to the shared
   * auth state (no extra network round-trip). Used after logo upload/remove
   * so the navbar avatar updates immediately.
   */
  applyRestaurantUpdate: (patch: RestaurantBrandingPatch) => void;
};

/** Restaurant fields the shared auth state can be patched with. */
export type RestaurantBrandingPatch = {
  id?: string;
  name?: string;
  slug?: string;
  description?: string | null;
  logoUrl?: string | null;
};

const useAuthUser = (): UseAuthUserResult => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();

  const fetchUser = useCallback(async () => {
    try {
      const data = await getMe();
      setUser(data);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response
        ?.status;

      if (status === 401) {
        // Token is missing, expired, or invalid — clear it and redirect.
        const { clearToken } = await import("../utils/authSession");
        clearToken();
        navigate("/login", { replace: true });
      }
      // Non-401 errors: leave the dashboard intact, just don't populate user.
    } finally {
      setIsLoading(false);
    }
  }, [navigate]);

  const applyRestaurantUpdate = useCallback(
    (patch: RestaurantBrandingPatch) => {
      setUser((prev) => {
        if (!prev) return prev;
        const base =
          prev.restaurant ??
          (patch.id && patch.name && patch.slug
            ? {
                id: patch.id,
                name: patch.name,
                slug: patch.slug,
                description: patch.description ?? null,
                logoUrl: patch.logoUrl ?? null,
              }
            : null);
        return {
          ...prev,
          restaurantName: patch.name ?? prev.restaurantName,
          restaurant: base
            ? {
                ...base,
                ...(patch.name !== undefined ? { name: patch.name } : {}),
                ...(patch.logoUrl !== undefined
                  ? { logoUrl: patch.logoUrl }
                  : {}),
              }
            : prev.restaurant,
        };
      });
    },
    [],
  );

  useEffect(() => {
    // The state updates happen only after `await getMe()` resolves (or in
    // the cleanup-guarded callbacks), never synchronously in the effect
    // body, which keeps this compliant with react-hooks/set-state-in-effect.
    let active = true;
    void (async () => {
      try {
        const data = await getMe();
        if (active) setUser(data);
      } catch (err: unknown) {
        const status = (err as { response?: { status?: number } })?.response
          ?.status;
        if (status === 401) {
          const { clearToken } = await import("../utils/authSession");
          clearToken();
          navigate("/login", { replace: true });
        }
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [navigate]);

  return {
    user,
    isLoading,
    refreshUser: fetchUser,
    applyRestaurantUpdate,
  };
};

export default useAuthUser;
