import api from "./api";

// ── Types ────────────────────────────────────────────────────────────────

/**
 * Category name (Phase 19). Categories are dynamic per-restaurant records;
 * this alias is kept for import compatibility — new code uses ids.
 */
export type MenuCategory = string;

/** A dynamic restaurant menu category (Phase 19). */
export interface MenuCategoryRecord {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  itemCount: number;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  category: MenuCategory;
  /** Authoritative category id (Phase 19); null on pre-migration rows. */
  categoryId: string | null;
  price: number;
  imageUrl: string;
  available: boolean;
}

/** Payload for creating a menu item. `image` is optional; when absent, use `imageUrl`. */
export interface CreateMenuItemInput {
  name: string;
  description?: string;
  category?: MenuCategory;
  /** Preferred: authoritative category id (Phase 19). */
  categoryId?: string;
  price: number;
  available?: boolean;
  /** Optional image file (multipart). */
  image?: File;
  /** Optional image URL when no file is uploaded. */
  imageUrl?: string;
}

/** Payload for updating a menu item. All fields are optional; omit to keep the existing value. */
export interface UpdateMenuItemInput {
  name?: string;
  description?: string;
  category?: MenuCategory;
  categoryId?: string;
  price?: number;
  available?: boolean;
  /** Optional image file (multipart). */
  image?: File;
  /** Optional image URL when no file is uploaded. */
  imageUrl?: string;
}

/** Confirmation payload returned by the backend's DELETE endpoint. */
export interface DeleteMenuItemResult {
  id: string;
  deleted: boolean;
}

/** Error shape returned by the shared Axios client on a non-2xx response. */
export interface ApiError {
  status: number;
  message: string;
}

/**
 * Standard success envelope used by every backend controller.
 * All menu endpoints return `{ success, message, data }` where `data` is
 * the actual payload (array / single item / delete confirmation).
 */
interface SuccessEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T;
}

/**
 * Extract a friendly ApiError from an unknown catch value.
 * Mirrors the convention used in authApi.ts.
 */
export function toMenuApiError(err: unknown): ApiError {
  const axiosErr = err as {
    response?: { status?: number; data?: { message?: string } };
    message?: string;
  };
  return {
    status: axiosErr.response?.status ?? 0,
    message:
      axiosErr.response?.data?.message ??
      axiosErr.message ??
      "Something went wrong. Please try again.",
  };
}

// ── Helpers ──────────────────────────────────────────────────────────────

/**
 * Build a FormData body from the item payload.
 *
 * - When `image` is present it is appended as a file part.
 * - Otherwise, if `imageUrl` is provided it is appended as a string part.
 * - `price` and `available` are serialized as strings (multipart convention).
 *
 * The Content-Type is intentionally left to Axios/browser so the
 * multipart/form-data boundary is generated automatically.
 */
function toFormData(payload: CreateMenuItemInput | UpdateMenuItemInput): FormData {
  const form = new FormData();

  if (payload.name !== undefined) form.append("name", payload.name);
  if (payload.description !== undefined) form.append("description", payload.description);
  if (payload.category !== undefined) form.append("category", payload.category);
  if (payload.categoryId !== undefined) form.append("categoryId", payload.categoryId);
  if (payload.price !== undefined) form.append("price", String(payload.price));
  if (payload.available !== undefined) form.append("available", String(payload.available));

  if (payload.image) {
    form.append("image", payload.image);
  } else if (payload.imageUrl !== undefined) {
    form.append("imageUrl", payload.imageUrl);
  }

  return form;
}

// ── API functions ────────────────────────────────────────────────────────
//
// All paths are relative to the shared api instance's baseURL, which already
// ends with /api. So "/menu" resolves to /api/menu. Never use "/api/menu"
// here — that would double the prefix and 404.

/**
 * GET /menu → { success, message, data: MenuItem[] }
 *
 * Returns every menu item for the authenticated restaurant.
 */
export const getMenuItems = async (): Promise<MenuItem[]> => {
  const response = await api.get<SuccessEnvelope<MenuItem[]>>("/menu");
  return response.data.data;
};

/**
 * POST /menu → { success, message, data: MenuItem }
 *
 * Creates a new menu item. The request body is multipart/form-data when an
 * image file is present; otherwise it is sent as a plain JSON body.
 *
 * - 201 → { success, message, data: MenuItem }.
 * - 400 → validation error (missing name / invalid price / bad category).
 */
export const createMenuItem = async (payload: CreateMenuItemInput): Promise<MenuItem> => {
  if (payload.image) {
    const response = await api.post<SuccessEnvelope<MenuItem>>(
      "/menu",
      toFormData(payload),
    );
    return response.data.data;
  }
  const response = await api.post<SuccessEnvelope<MenuItem>>("/menu", payload);
  return response.data.data;
};

/**
 * PATCH /menu/:id → { success, message, data: MenuItem }
 *
 * Updates an existing menu item. Only the fields present in the payload are
 * changed; omitted fields keep their current value on the server.
 *
 * - multipart/form-data when `image` is present; JSON otherwise.
 * - 200 → { success, message, data: MenuItem }.
 * - 404 → menu item not found.
 */
export const updateMenuItem = async (
  id: string,
  payload: UpdateMenuItemInput,
): Promise<MenuItem> => {
  const url = `/menu/${id}`;

  // The backend PATCH /api/menu/:id route is wired with multer
  // (`upload.single("image")`), so it accepts `multipart/form-data` when an
  // image file is present. When no file is selected we send a plain JSON
  // body (the backend's `validateUpdateMenuItem` handles JSON natively, so a
  // text-field-only save like "change the price" still works).
  //
  // The shared axios instance must NOT force `Content-Type: application/json`
  // globally, otherwise a `FormData` body is serialised as a JSON object and
  // the uploaded file part is lost (which is what caused images to not
  // persist). With the header unset, axios auto-sets the multipart boundary.
  if (payload.image) {
    const response = await api.patch<SuccessEnvelope<MenuItem>>(
      url,
      toFormData(payload),
    );
    return response.data.data;
  }
  const response = await api.patch<SuccessEnvelope<MenuItem>>(url, payload);
  return response.data.data;
};

/**
 * DELETE /menu/:id → { success, message, data: { id, deleted: true } }
 *
 * - 200 → { success, message, data: { id, deleted } }.
 * - 404 → menu item not found.
 */
export const deleteMenuItem = async (
  id: string,
): Promise<DeleteMenuItemResult> => {
  const response = await api.delete<SuccessEnvelope<DeleteMenuItemResult>>(
    `/menu/${id}`,
  );
  return response.data.data;
};

/**
 * PATCH /menu/:id/availability → { success, message, data: MenuItem }
 *
 * Convenience fast-path for toggling the available flag without touching
 * the other fields. Sends a small JSON `{ available }` body (no multer
 * needed on the backend side).
 *
 * - 200 → { success, message, data: MenuItem }.
 * - 404 → menu item not found.
 */
/**
 * Dynamic categories (Phase 19) — same shared Axios client.
 * GET is open to every authenticated principal of the restaurant;
 * mutations are OWNER/MANAGER (enforced server-side).
 */
export const getMenuCategories = async (): Promise<MenuCategoryRecord[]> => {
  const response =
    await api.get<SuccessEnvelope<MenuCategoryRecord[]>>("/menu/categories");
  return response.data.data;
};

export const createMenuCategory = async (
  name: string,
): Promise<MenuCategoryRecord> => {
  const response = await api.post<SuccessEnvelope<MenuCategoryRecord>>(
    "/menu/categories",
    { name },
  );
  return response.data.data;
};

export const updateMenuCategory = async (
  id: string,
  data: { name?: string; sortOrder?: number; active?: boolean },
): Promise<MenuCategoryRecord> => {
  const response = await api.patch<SuccessEnvelope<MenuCategoryRecord>>(
    `/menu/categories/${id}`,
    data,
  );
  return response.data.data;
};

export const reorderMenuCategories = async (
  order: string[],
): Promise<MenuCategoryRecord[]> => {
  const response = await api.post<SuccessEnvelope<MenuCategoryRecord[]>>(
    "/menu/categories/reorder",
    { order },
  );
  return response.data.data;
};

export const deleteMenuCategory = async (
  id: string,
  reassignToCategoryId?: string,
): Promise<void> => {
  await api.delete(`/menu/categories/${id}`, {
    data: reassignToCategoryId ? { reassignToCategoryId } : undefined,
  });
};

export const updateMenuItemAvailability = async (
  id: string,
  available: boolean,
): Promise<MenuItem> => {
  const response = await api.patch<SuccessEnvelope<MenuItem>>(
    `/menu/${id}/availability`,
    { available },
  );
  return response.data.data;
};
