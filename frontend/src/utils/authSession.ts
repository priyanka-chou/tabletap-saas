// Frontend auth-token persistence.
//
// Stores the JWT returned by POST /auth/login in sessionStorage.
// sessionStorage is used (not localStorage) so the session is automatically
// cleared when the browser tab closes, matching the backend's
// stateless-JWT design.
//
// The token is read by:
//   - ProtectedRoute  (gate check)
//   - any future API client (attach as Authorization: Bearer <token>)
//
// No passwords or secrets beyond the opaque JWT itself are stored.

const TOKEN_KEY = "tabletap.token";

export const storeToken = (token: string): void => {
  sessionStorage.setItem(TOKEN_KEY, token);
};

export const getStoredToken = (): string | null => {
  return sessionStorage.getItem(TOKEN_KEY);
};

export const clearToken = (): void => {
  sessionStorage.removeItem(TOKEN_KEY);
};

/**
 * Returns true when a non-empty JWT is present in sessionStorage.
 * This is the check ProtectedRoute uses to gate routes.
 *
 * In a production build with a real API client, this would be replaced by
 * a token-expiry check or a GET /auth/me call. The boolean presence check
 * is correct for the current mock-login architecture.
 */
export const isAuthenticated = (): boolean => {
  return getStoredToken() !== null;
};
