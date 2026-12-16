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

  useEffect(() => {
    fetchUser();
  }, [fetchUser]);

  return { user, isLoading, refreshUser: fetchUser };
};

export default useAuthUser;
