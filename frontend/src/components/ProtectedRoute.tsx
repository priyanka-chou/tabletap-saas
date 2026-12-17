import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { isAuthenticated } from "../utils/authSession";

type ProtectedRouteProps = {
  children: ReactNode;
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
const ProtectedRoute = ({ children }: ProtectedRouteProps) => {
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

  return <>{children}</>;
};

export default ProtectedRoute;
