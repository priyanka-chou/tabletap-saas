import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import {
  Building,
  KeyRound,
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
  type DaySchedule,
  type RestaurantSettings,
  type WeekdayKey,
} from "../services/settingsApi";
import { useNavigate, Link, useOutletContext } from "react-router-dom";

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

// ── Operating-hours editor constants (module scope: stable, no hook deps) ──

const WEEKDAYS: { key: WeekdayKey; label: string }[] = [
  { key: "mon", label: "Monday" },
  { key: "tue", label: "Tuesday" },
  { key: "wed", label: "Wednesday" },
  { key: "thu", label: "Thursday" },
  { key: "fri", label: "Friday" },
  { key: "sat", label: "Saturday" },
  { key: "sun", label: "Sunday" },
];

const defaultDay = (): DaySchedule => ({
  open: "09:00",
  close: "22:00",
  closed: true,
});

// ── Page ──────────────────────────────────────────────────────────────────

const SettingsPage = () => {
  const navigate = useNavigate();
  // Provided by RestaurantLayout so a saved rename updates the header and
  // every other piece of chrome reading the shared auth user.
  const { refreshUser } = useOutletContext<{
    refreshUser?: () => Promise<void>;
  } | null>() ?? {};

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

  // Phase 18: weekly operating-hours editor state. `hoursCleared` sends
  // operatingHours:null on save (always-open). Days default to closed
  // with 09:00–22:00 prefilled until the owner configures them.
  const [hoursTimezone, setHoursTimezone] = useState("Asia/Kolkata");
  const [weekly, setWeekly] = useState<Record<WeekdayKey, DaySchedule>>(() => ({
    mon: defaultDay(),
    tue: defaultDay(),
    wed: defaultDay(),
    thu: defaultDay(),
    fri: defaultDay(),
    sat: defaultDay(),
    sun: defaultDay(),
  }));
  const [hoursCleared, setHoursCleared] = useState(false);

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
      // Phase 18: initialize the weekly editor from the normalized
      // schedule (null = always open; editor starts from closed days).
      const oh = settingsView?.operatingHours as
        | {
            timezone?: string;
            weekly?: Record<string, DaySchedule>;
            open?: string | null;
            close?: string | null;
          }
        | null
        | undefined;
      if (oh) {
        if (typeof oh.timezone === "string" && oh.timezone) {
          setHoursTimezone(oh.timezone);
        }
        if (oh.weekly) {
          setWeekly((prev) => {
            const next = { ...prev };
            for (const { key } of WEEKDAYS) {
              if (oh.weekly?.[key]) next[key] = oh.weekly[key];
            }
            return next;
          });
        } else if (oh.open && oh.close) {
          // Legacy {open,close} defensive conversion (older API shape).
          const legacyDay: DaySchedule = {
            open: oh.open,
            close: oh.close,
            closed: false,
          };
          setWeekly({
            mon: { ...legacyDay },
            tue: { ...legacyDay },
            wed: { ...legacyDay },
            thu: { ...legacyDay },
            fri: { ...legacyDay },
            sat: { ...legacyDay },
            sun: { ...legacyDay },
          });
        }
      }
    } catch (err) {
      setPageError(toRestaurantApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      // Yield once so no state is written synchronously from the effect
      // body; the fetch then runs with its normal loading/error handling.
      await Promise.resolve();
      if (active) await fetchRestaurant();
    })();
    return () => {
      active = false;
    };
  }, [fetchRestaurant]);

  const saveInfo = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setInfoSaving(true);
    setInfoError("");
    try {
      const updated = await updateRestaurant({
        name: info.restaurantName.trim() || undefined,
        phone: info.phone.trim() || null,
        address: info.address.trim() || null,
      });
      // Keep the form and the shared layout chrome (header/account area)
      // in sync with the backend's saved record.
      setInfo((prev) => ({ ...prev, restaurantName: updated.name }));
      await refreshUser?.();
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
      await updateSettings({
        settings: settingsPayload,
        // Phase 18: weekly schedule (normalized by the backend); null
        // clears to always-open. Other settings keys are preserved by
        // sending the full settings payload as before.
        operatingHours: hoursCleared
          ? null
          : { timezone: hoursTimezone, weekly },
      });
      setSettingsSaved(true);
      window.setTimeout(() => setSettingsSaved(false), 2000);
    } catch (err) {
      setSettingsError(toSettingsApiError(err).message);
    } finally {
      setSettingsSaving(false);
    }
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

            {/* ── Operating hours (Phase 18) ─────────────────────── */}
            <div className="space-y-3 border-t border-orange-100 pt-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-slate-800">
                    Operating hours
                  </p>
                  <p className="text-xs text-slate-500">
                    Customers can only order while open. A closing time
                    earlier than opening runs past midnight; equal times
                    mean open 24 hours that day.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setHoursCleared((v) => !v)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                    hoursCleared
                      ? "border-orange-400 bg-orange-500 text-white"
                      : "border-orange-200 text-slate-600 hover:bg-orange-50"
                  }`}
                  aria-pressed={hoursCleared}
                >
                  Always open (no schedule)
                </button>
              </div>

              <div>
                <label htmlFor="setting-timezone" className={labelClass}>
                  Timezone
                </label>
                <input
                  id="setting-timezone"
                  type="text"
                  list="tz-suggestions"
                  value={hoursTimezone}
                  disabled={hoursCleared}
                  onChange={(event) => {
                    setHoursTimezone(event.target.value);
                    setHoursCleared(false);
                  }}
                  className={inputClass}
                  placeholder="Asia/Kolkata"
                />
                <datalist id="tz-suggestions">
                  <option value="Asia/Kolkata" />
                  <option value="Asia/Dubai" />
                  <option value="Asia/Singapore" />
                  <option value="Europe/London" />
                  <option value="America/New_York" />
                  <option value="UTC" />
                </datalist>
              </div>

              {WEEKDAYS.map(({ key, label }) => {
                const day = weekly[key];
                const overnight =
                  !day.closed &&
                  day.open !== null &&
                  day.close !== null &&
                  day.close < day.open;
                const fullDay =
                  !day.closed &&
                  day.open !== null &&
                  day.open === day.close;
                return (
                  <div
                    key={key}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-orange-100 bg-orange-50/50 p-3"
                  >
                    <span className="w-24 text-sm font-semibold text-slate-700">
                      {label}
                    </span>
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-600">
                      <input
                        type="checkbox"
                        checked={day.closed}
                        disabled={hoursCleared}
                        onChange={(event) =>
                          setWeekly((prev) => ({
                            ...prev,
                            [key]: { ...prev[key], closed: event.target.checked },
                          }))
                        }
                        className={checkboxClass}
                        aria-label={`${label} closed`}
                      />
                      Closed
                    </label>
                    <input
                      type="time"
                      aria-label={`${label} opening time`}
                      disabled={hoursCleared || day.closed}
                      value={day.open ?? ""}
                      onChange={(event) =>
                        setWeekly((prev) => ({
                          ...prev,
                          [key]: { ...prev[key], open: event.target.value || null },
                        }))
                      }
                      className="rounded-lg border border-orange-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-orange-400 disabled:opacity-40"
                    />
                    <span className="text-xs text-slate-400">to</span>
                    <input
                      type="time"
                      aria-label={`${label} closing time`}
                      disabled={hoursCleared || day.closed}
                      value={day.close ?? ""}
                      onChange={(event) =>
                        setWeekly((prev) => ({
                          ...prev,
                          [key]: { ...prev[key], close: event.target.value || null },
                        }))
                      }
                      className="rounded-lg border border-orange-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-orange-400 disabled:opacity-40"
                    />
                    {overnight && (
                      <span className="text-xs font-medium text-orange-600">
                        Runs past midnight
                      </span>
                    )}
                    {fullDay && (
                      <span className="text-xs font-medium text-orange-600">
                        Open 24 hours
                      </span>
                    )}
                  </div>
                );
              })}
              {hoursCleared && (
                <p className="text-xs text-slate-500">
                  No schedule — customers can order at any time.
                </p>
              )}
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
            {/*
              Password changes are handled via the Forgot Password OTP flow
              (POST /api/auth/forgot-password → /api/auth/verify-reset-otp →
              /api/auth/reset-password). There is no direct "change password"
              endpoint, so link users to that flow instead of showing a
              fake form that does nothing.
            */}
            <div className="rounded-xl border border-orange-100 bg-orange-50/50 p-4">
              <p className="text-sm font-semibold text-slate-700">
                Change password
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Password changes use the secure Forgot Password flow. Click
                below to start.
              </p>
              <Link
                to="/forgot-password"
                className="mt-3 inline-flex items-center gap-2 rounded-xl border border-orange-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-orange-50"
              >
                <KeyRound className="h-4 w-4 text-orange-500" />
                Reset Password
              </Link>
            </div>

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
