import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import {
  Building,
  Loader2,
  LogOut,
  Save,
  Settings as SettingsIcon,
  UserRound,
} from "lucide-react";
import DashboardPanel from "../components/Restaurant/DashboardPanel";
import { logout } from "../services/authApi";
import {
  getRestaurant,
  updateRestaurant,
  toRestaurantApiError,
} from "../services/restaurantApi";
import {
  getSettings,
  updateSettings,
  toSettingsApiError,
  type RestaurantSettings,
} from "../services/settingsApi";
import { useNavigate } from "react-router-dom";

// ── Types ────────────────────────────────────────────────────────────────

type RestaurantInfo = {
  restaurantName: string;
  ownerName: string;
  email: string;
  phone: string;
  address: string;
};

type SettingsForm = {
  currency: string;
  taxRate: string; // displayed as "18" for 18%
  allowPreOrder: boolean;
  requireTip: boolean;
};

type PasswordState = {
  current: string;
  next: string;
  confirm: string;
};

// ── Page ──────────────────────────────────────────────────────────────────

const SettingsPage = () => {
  const navigate = useNavigate();

  const [settings, setSettings] = useState<SettingsForm>({
    currency: "INR",
    taxRate: "18",
    allowPreOrder: true,
    requireTip: false,
  });

  const [info, setInfo] = useState<RestaurantInfo>({
    restaurantName: "",
    ownerName: "",
    email: "",
    phone: "",
    address: "",
  });
  const [infoSaving, setInfoSaving] = useState(false);
  const [infoSaved, setInfoSaved] = useState(false);
  const [infoError, setInfoError] = useState("");

  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [settingsError, setSettingsError] = useState("");

  const [password, setPassword] = useState<PasswordState>({
    current: "",
    next: "",
    confirm: "",
  });
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordSaving] = useState(false);

  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");

  const fetchRestaurant = useCallback(async () => {
    setLoading(true);
    setPageError("");
    try {
      const [rest, settingsView] = await Promise.all([
        getRestaurant(),
        getSettings().catch(() => null),
      ]);
      setInfo({
        restaurantName: rest.name,
        ownerName: "",
        email: "",
        phone: rest.phone ?? "",
        address: rest.address ?? "",
      });
      if (settingsView?.settings) {
        const s = settingsView.settings;
        setSettings({
          currency: (s.currency as string) ?? "INR",
          taxRate: String(Math.round(((s.taxRate as number) ?? 0.18) * 100)),
          allowPreOrder: (s.allowPreOrder as boolean) ?? true,
          requireTip: (s.requireTip as boolean) ?? false,
        });
      }
    } catch (err) {
      setPageError(toRestaurantApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRestaurant();
  }, [fetchRestaurant]);

  const saveInfo = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setInfoSaving(true);
    setInfoError("");
    try {
      await updateRestaurant({
        name: info.restaurantName.trim() || undefined,
        phone: info.phone.trim() || null,
        address: info.address.trim() || null,
      });
      setInfoSaved(true);
      window.setTimeout(() => setInfoSaved(false), 2000);
    } catch (err) {
      setInfoError(toRestaurantApiError(err).message);
    } finally {
      setInfoSaving(false);
    }
  };

  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSettingsSaving(true);
    setSettingsError("");
    try {
      const taxPercent = Number(settings.taxRate);
      const settingsPayload: RestaurantSettings = {
        currency: settings.currency,
        taxRate: Number.isNaN(taxPercent) ? 0 : taxPercent / 100,
        allowPreOrder: settings.allowPreOrder,
        requireTip: settings.requireTip,
      };
      await updateSettings({ settings: settingsPayload });
      setSettingsSaved(true);
      window.setTimeout(() => setSettingsSaved(false), 2000);
    } catch (err) {
      setSettingsError(toSettingsApiError(err).message);
    } finally {
      setSettingsSaving(false);
    }
  };

  const savePassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (password.next.length < 8) {
      setPasswordMessage("New password must be at least 8 characters.");
      return;
    }
    if (password.next !== password.confirm) {
      setPasswordMessage("Passwords do not match.");
      return;
    }

    // The reset-password flow requires the forgot-password OTP flow.
    // For now, show a clear message.
    setPasswordMessage(
      "Use the Forgot Password flow to reset your password.",
    );
    window.setTimeout(() => setPasswordMessage(""), 4000);
  };

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const inputClass =
    "w-full rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

  const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

  const checkboxClass =
    "h-5 w-5 rounded border-orange-300 text-orange-600 focus:ring-orange-200";

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
      </div>
    );
  }

  return (
    <>
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
          Settings
        </h1>
        <p className="mt-1 text-base text-slate-600">
          Configure your restaurant and account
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

      <div className="mt-6 space-y-6">
        {/* ── Restaurant Information ────────────────────────────── */}
        <DashboardPanel
          title="Restaurant Information"
          subtitle="Update your restaurant's public details"
          icon={Building}
        >
          <form onSubmit={saveInfo} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="setting-restaurant" className={labelClass}>
                  Restaurant name
                </label>
                <input
                  id="setting-restaurant"
                  type="text"
                  value={info.restaurantName}
                  onChange={(event) =>
                    setInfo((prev) => ({
                      ...prev,
                      restaurantName: event.target.value,
                    }))
                  }
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="setting-phone" className={labelClass}>
                  Phone
                </label>
                <input
                  id="setting-phone"
                  type="tel"
                  value={info.phone}
                  onChange={(event) =>
                    setInfo((prev) => ({
                      ...prev,
                      phone: event.target.value,
                    }))
                  }
                  className={inputClass}
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="setting-address" className={labelClass}>
                  Address
                </label>
                <textarea
                  id="setting-address"
                  rows={2}
                  value={info.address}
                  onChange={(event) =>
                    setInfo((prev) => ({
                      ...prev,
                      address: event.target.value,
                    }))
                  }
                  className={inputClass}
                />
              </div>
            </div>

            {infoError && (
              <p role="alert" className="text-sm font-medium text-red-600">
                {infoError}
              </p>
            )}

            <button
              type="submit"
              disabled={infoSaving}
              className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 disabled:opacity-50"
            >
              {infoSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {infoSaved ? "Saved!" : "Save Changes"}
            </button>
          </form>
        </DashboardPanel>

        {/* ── Restaurant Settings ───────────────────────────────── */}
        <DashboardPanel
          title="Restaurant Settings"
          subtitle="Configure operating preferences"
          icon={SettingsIcon}
        >
          <form onSubmit={saveSettings} className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="setting-currency" className={labelClass}>
                  Currency
                </label>
                <select
                  id="setting-currency"
                  value={settings.currency}
                  onChange={(event) =>
                    setSettings((prev) => ({
                      ...prev,
                      currency: event.target.value,
                    }))
                  }
                  className={inputClass}
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                </select>
              </div>

              <div>
                <label htmlFor="setting-tax" className={labelClass}>
                  Tax (%)
                </label>
                <input
                  id="setting-tax"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={settings.taxRate}
                  onChange={(event) =>
                    setSettings((prev) => ({
                      ...prev,
                      taxRate: event.target.value,
                    }))
                  }
                  className={inputClass}
                  placeholder="18"
                />
              </div>
            </div>

            <div className="space-y-3">
              <label
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-orange-100 bg-orange-50/50 p-3"
              >
                <input
                  type="checkbox"
                  checked={settings.allowPreOrder}
                  onChange={(event) =>
                    setSettings((prev) => ({
                      ...prev,
                      allowPreOrder: event.target.checked,
                    }))
                  }
                  className={checkboxClass}
                />
                <span className="text-sm font-semibold text-slate-700">
                  Allow pre-ordering
                </span>
              </label>

              <label
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-orange-100 bg-orange-50/50 p-3"
              >
                <input
                  type="checkbox"
                  checked={settings.requireTip}
                  onChange={(event) =>
                    setSettings((prev) => ({
                      ...prev,
                      requireTip: event.target.checked,
                    }))
                  }
                  className={checkboxClass}
                />
                <span className="text-sm font-semibold text-slate-700">
                  Require tip at checkout
                </span>
              </label>
            </div>

            {settingsError && (
              <p role="alert" className="text-sm font-medium text-red-600">
                {settingsError}
              </p>
            )}

            <button
              type="submit"
              disabled={settingsSaving}
              className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 disabled:opacity-50"
            >
              {settingsSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {settingsSaved ? "Saved!" : "Save Settings"}
            </button>
          </form>
        </DashboardPanel>

        {/* ── Account ───────────────────────────────────────────── */}
        <DashboardPanel
          title="Account"
          subtitle="Manage your login credentials"
          icon={UserRound}
        >
          <div className="space-y-5">
            <form onSubmit={savePassword} className="space-y-4">
              <div>
                <label htmlFor="password-current" className={labelClass}>
                  Current password
                </label>
                <input
                  id="password-current"
                  type="password"
                  autoComplete="current-password"
                  value={password.current}
                  onChange={(event) =>
                    setPassword((prev) => ({
                      ...prev,
                      current: event.target.value,
                    }))
                  }
                  className={inputClass}
                  placeholder="Enter current password"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="password-next" className={labelClass}>
                    New password
                  </label>
                  <input
                    id="password-next"
                    type="password"
                    autoComplete="new-password"
                    value={password.next}
                    onChange={(event) =>
                      setPassword((prev) => ({
                        ...prev,
                        next: event.target.value,
                      }))
                    }
                    className={inputClass}
                    placeholder="Minimum 8 characters"
                  />
                </div>

                <div>
                  <label htmlFor="password-confirm" className={labelClass}>
                    Confirm new password
                  </label>
                  <input
                    id="password-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={password.confirm}
                    onChange={(event) =>
                      setPassword((prev) => ({
                        ...prev,
                        confirm: event.target.value,
                      }))
                    }
                    className={inputClass}
                    placeholder="Re-enter new password"
                  />
                </div>
              </div>

              {passwordMessage && (
                <p
                  role="alert"
                  className={`text-sm font-medium ${
                    passwordMessage.includes("Saved") ||
                    passwordMessage.includes("updated")
                      ? "text-emerald-600"
                      : "text-red-600"
                  }`}
                >
                  {passwordMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={passwordSaving}
                className="inline-flex items-center gap-2 rounded-xl border border-orange-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-orange-50 disabled:opacity-50"
              >
                Change Password
              </button>
            </form>

            <div className="border-t border-orange-50 pt-5">
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-5 py-2.5 text-sm font-bold text-red-600 transition hover:bg-red-100"
              >
                <LogOut className="h-4 w-4" />
                Logout
              </button>
            </div>
          </div>
        </DashboardPanel>
      </div>
    </>
  );
};

export default SettingsPage;
