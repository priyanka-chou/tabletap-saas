import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import { Loader2, MapPin, Phone, Save, User } from "lucide-react";
import DashboardPanel from "../components/Restaurant/DashboardPanel";
import {
  getRestaurant,
  updateRestaurant,
  toRestaurantApiError,
} from "../services/restaurantApi";

// ── Types ──────────────────────────────────────────────────────────────

type ProfileForm = {
  name: string;
  phone: string;
  address: string;
};

// ── Page ───────────────────────────────────────────────────────────────

/**
 * Restaurant profile page.
 *
 * Fetches the logged-in restaurant's profile via GET /restaurants/me
 * (existing restaurantApi service, shared authenticated Axios client),
 * populates the form, and submits updates via PUT /restaurants/me.
 *
 * Note: the restaurant profile endpoint manages name, phone, address and
 * logoUrl. Account email lives on the AuthUser record and is changed
 * through the secure Forgot Password flow, so it is not editable here.
 */

const ProfilePage = () => {
  const [form, setForm] = useState<ProfileForm>({
    name: "",
    phone: "",
    address: "",
  });

  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const fetchRestaurant = useCallback(async () => {
    setLoading(true);
    setPageError("");
    try {
      const restaurant = await getRestaurant();
      setForm({
        name: restaurant.name,
        phone: restaurant.phone ?? "",
        address: restaurant.address ?? "",
      });
    } catch (err) {
      setPageError(toRestaurantApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRestaurant();
  }, [fetchRestaurant]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    // Prevent duplicate submissions while a request is already in flight.
    if (saving) return;

    setSaving(true);
    setPageError("");
    try {
      await updateRestaurant({
        name: form.name.trim() || undefined,
        phone: form.phone.trim() || null,
        address: form.address.trim() || null,
      });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setPageError(toRestaurantApiError(err).message);
    } finally {
      setSaving(false);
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
        subtitle="Your restaurant name, phone, and address appear on customer-facing pages."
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
