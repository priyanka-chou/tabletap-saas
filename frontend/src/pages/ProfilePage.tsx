import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  Loader2,
  MapPin,
  Phone,
  Save,
  User,
  Upload,
  Trash2,
} from "lucide-react";
import DashboardPanel from "../components/Restaurant/DashboardPanel";
import RestaurantLogo from "../components/Restaurant/RestaurantLogo";
import Toast from "../components/ui/Toast";
import { useOutletContext } from "react-router-dom";
import {
  getRestaurant,
  updateRestaurant,
  uploadRestaurantLogo,
  removeRestaurantLogo,
  toRestaurantApiError,
} from "../services/restaurantApi";

// ── Types ──────────────────────────────────────────────────────────────

type ProfileForm = {
  name: string;
  phone: string;
  address: string;
  description: string;
};

type ToastState = { message: string; type: "success" | "error" } | null;

// ── Page ───────────────────────────────────────────────────────────────

/**
 * Restaurant profile page.
 *
 * Fetches the logged-in restaurant's profile via GET /restaurants/me
 * (existing restaurantApi service, shared authenticated Axios client),
 * populates the form, and submits updates via PUT /restaurants/me.
 *
 * Phase 20 additions: the restaurant description (editable here and
 * shown on the public menu), logo preview, logo upload (POST
 * /restaurants/me/logo) and logo removal (DELETE
 * /restaurants/me/logo). Both logo endpoints are OWNER-only on the
 * backend; the buttons are shown to the owner profile only.
 *
 * Note: the restaurant profile endpoint manages name, phone, address,
 * description and logoUrl. Account email lives on the AuthUser record
 * and is changed through the secure Forgot Password flow, so it is not
 * editable here.
 */

const ProfilePage = () => {
  // Provided by RestaurantLayout: re-fetch the shared auth user after a
  // successful profile save so the header/navbar name updates immediately.
  const { refreshUser, applyRestaurantUpdate } = useOutletContext<{
    refreshUser?: () => Promise<void>;
    applyRestaurantUpdate?: (patch: {
      id?: string;
      name?: string;
      slug?: string;
      description?: string | null;
      logoUrl?: string | null;
    }) => void;
  } | null>() ?? {};

  const [form, setForm] = useState<ProfileForm>({
    name: "",
    phone: "",
    address: "",
    description: "",
  });

  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchRestaurant = useCallback(async () => {
    setLoading(true);
    setPageError("");
    try {
      const restaurant = await getRestaurant();
      setForm({
        name: restaurant.name,
        phone: restaurant.phone ?? "",
        address: restaurant.address ?? "",
        description: restaurant.description ?? "",
      });
      setLogoUrl(restaurant.logoUrl);
    } catch (err) {
      setPageError(toRestaurantApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const restaurant = await getRestaurant();
        if (!active) return;
        setForm({
          name: restaurant.name,
          phone: restaurant.phone ?? "",
          address: restaurant.address ?? "",
          description: restaurant.description ?? "",
        });
        setLogoUrl(restaurant.logoUrl);
      } catch (err) {
        if (active) setPageError(toRestaurantApiError(err).message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const showToast = (message: string, type: "success" | "error") => {
    setToast({ message, type });
  };

  const dismissToast = () => setToast(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    // Prevent duplicate submissions while a request is already in flight.
    if (saving) return;

    setSaving(true);
    setPageError("");
    try {
      const updated = await updateRestaurant({
        name: form.name.trim() || undefined,
        phone: form.phone.trim() || null,
        address: form.address.trim() || null,
        description: form.description.trim() || null,
      });
      // Only the name is mirrored locally; other fields keep their edited
      // values, and the shared auth user is refreshed from the backend.
      setForm((prev) => ({ ...prev, name: updated.name }));
      await refreshUser?.();
      setSaved(true);
      showToast("Profile updated successfully.", "success");
      window.setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setPageError(toRestaurantApiError(err).message);
      showToast(toRestaurantApiError(err).message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleLogoFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setPageError("");
    try {
      const updated = await uploadRestaurantLogo(file);
      // Use the API response directly: update the Profile preview and the
      // shared auth state consumed by the navbar avatar in one step.
      setLogoUrl(updated.logoUrl);
      applyRestaurantUpdate?.(updated);
      showToast("Logo uploaded successfully.", "success");
    } catch (err) {
      const message = toRestaurantApiError(err).message;
      setPageError(message);
      showToast(message, "error");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleRemoveLogo = async () => {
    setRemoving(true);
    setPageError("");
    try {
      const updated = await removeRestaurantLogo();
      setLogoUrl(null);
      applyRestaurantUpdate?.(updated);
      showToast("Logo removed successfully.", "success");
    } catch (err) {
      const message = toRestaurantApiError(err).message;
      setPageError(message);
      showToast(message, "error");
    } finally {
      setRemoving(false);
    }
  };

  const inputClass =
    "w-full rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

  const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto p-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">
          <User className="mr-2 h-5 w-5 inline" /> Profile
        </h1>
        <p className="mt-1 text-slate-600">
          Update your restaurant&apos;s public profile details.
        </p>
      </div>

      {toast && (
        <div className="mt-4">
          <Toast message={toast.message} type={toast.type} onClose={dismissToast} />
        </div>
      )}

      {pageError && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={fetchRestaurant}
            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      <DashboardPanel
        title="Profile Information"
        subtitle="Your restaurant name, phone, address and description appear on customer-facing pages."
        icon={User}
      >
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label htmlFor="profile-name" className={labelClass}>
              <span className="flex items-center gap-1">
                <User className="h-4 w-4" /> Restaurant name
              </span>
            </label>
            <input
              id="profile-name"
              type="text"
              value={form.name}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, name: event.target.value }))
              }
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="profile-phone" className={labelClass}>
              <span className="flex items-center gap-1">
                <Phone className="h-4 w-4" /> Phone
              </span>
            </label>
            <input
              id="profile-phone"
              type="tel"
              value={form.phone}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, phone: event.target.value }))
              }
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="profile-address" className={labelClass}>
              <span className="flex items-center gap-1">
                <MapPin className="h-4 w-4" /> Address
              </span>
            </label>
            <textarea
              id="profile-address"
              rows={2}
              value={form.address}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, address: event.target.value }))
              }
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="profile-description" className={labelClass}>
              <span className="flex items-center gap-1">
                <User className="h-4 w-4" /> Description
              </span>
            </label>
            <textarea
              id="profile-description"
              rows={3}
              value={form.description}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, description: event.target.value }))
              }
              className={inputClass}
            />
            <p className="mt-1 text-xs text-slate-400">
              Shown on the customer-facing menu (max 500 characters).
            </p>
          </div>

          <div className="rounded-xl border border-orange-100 bg-orange-50/40 p-4">
            <p className="mb-2 text-sm font-semibold text-slate-700">
              Logo
            </p>
            {logoUrl ? (
              <div className="mb-3 flex items-center gap-3">
                <RestaurantLogo
                  size="md"
                  name={form.name || "Restaurant"}
                  logoUrl={logoUrl}
                />
              </div>
            ) : (
              <p className="mb-3 text-sm text-slate-500">
                No logo set.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={handleLogoFileChange}
                data-testid="logo-file-input"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-orange-200 bg-white px-4 py-2.5 text-sm font-bold text-orange-600 transition hover:bg-orange-50 disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {uploading ? "Uploading..." : "Upload logo"}
              </button>
              {logoUrl && (
                <button
                  type="button"
                  disabled={removing}
                  onClick={handleRemoveLogo}
                  className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-white px-4 py-2.5 text-sm font-bold text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                >
                  {removing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  Remove logo
                </button>
              )}
            </div>
          </div>

          {saved && (
            <p className="mt-1 text-sm font-medium text-green-700">
              Profile updated successfully.
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            {saved ? "Saved!" : "Update Profile"}
          </button>
        </form>
      </DashboardPanel>
    </div>
  );
};

export default ProfilePage;
