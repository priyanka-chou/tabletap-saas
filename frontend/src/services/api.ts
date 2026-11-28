import axios from "axios";
import { getStoredToken } from "../utils/authSession";

/**
 * Shared Axios instance for all TableTap API calls.
 *
 * - baseURL points to the backend server.
 * - An interceptors automatically attaches the stored JWT to every
 *   request as an Authorization: Bearer header.
 * - A response interceptor clears the stored token on 401 so the
 *   ProtectedRoute redirect happens naturally on the next render.
 */
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? "http://localhost:3001/api",
  timeout: 15_000,
  headers: { "Content-Type": "application/json" },
});

// ── Request interceptor: attach JWT ─────────────────────────────────────
api.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// ── Response interceptor: auto-logout on 401 ────────────────────────────
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // 401 = invalid/expired token → clear it so the app redirects to /login.
    if (error.response?.status === 401) {
      import("../utils/authSession").then(({ clearToken }) => clearToken());
    }
    return Promise.reject(error);
  },
);

export default api;
