import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { isAuthenticated } from "../utils/authSession";
import { getPrincipalHints, roleAllows, type RoleKey } from "../utils/roles";

type ProtectedRouteProps = {
  children: ReactNode;
  /**
   * Optional role gate (Phase 17, UX layer only — the backend enforces
   * authorization authoritatively). When the signed-in principal's role
   * is not allowed, render null and bounce to the dashboard.
   */
  roles?: RoleKey[];
};

/**
 * Gates a route behind the auth token check.
 *
 * - If a valid token is stored in sessionStorage (set by LoginPage on
 *   successful login), the requested page renders.
 * - If no token is present the user is redirected to /login with the
 *   original destination preserved in React Router location state, so
 *   LoginPage can send them back after login without relying on URL
 *   query-string encoding.
 */
const ProtectedRoute = ({ children, roles }: ProtectedRouteProps) => {
  const location = useLocation();

  if (!isAuthenticated()) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname + location.search }}
      />
    );
  }

  if (roles && !roleAllows(getPrincipalHints(), roles)) {
    return <Navigate to="/restaurant/dashboard" replace />;
  }

  return <>{children}</>;
};

export default ProtectedRoute;
