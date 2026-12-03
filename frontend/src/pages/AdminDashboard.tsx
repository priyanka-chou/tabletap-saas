import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  Loader2,
  Lock,
  ShieldCheck,
  Subtitles,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  getAdminRestaurants,
  getAdminActivity,
  setRestaurantStatus,
  toAdminApiError,
  type AdminActivity,
  type AdminRestaurant,
} from "../services/adminApi";
import useAuthUser from "../hooks/useAuthUser";

/**
 * AdminDashboard — the super-admin panel for the TableTap operator.
 *
 * Access is controlled server-side: the backend's /api/admin/* routes
 * require the caller's JWT email to match the ADMIN_EMAIL env var
 * (`requireSuperAdmin`). A user who is not the configured admin gets a
 * 403 from the API; the UI then shows a "not authorized" panel with a
 * link back to the restaurant app. This page is intentionally *not*
 * gated on the frontend by role — the backend is the source of truth,
 * so a malicious user editing the URL still gets a 403.
 *
 * The panel surfaces three concerns:
 *   - Registered restaurants (list + owner + subscription + status).
 *   - Suspend / re-enable a restaurant (one click, server-side enforced).
 *   - Platform activity (counts + 30-day revenue) so the operator can
 *     see if the platform is actually being used.
 */

// ── Helpers ───────────────────────────────────────────────────────────────

const formatInr = (n: number): string =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

const formatDate = (iso: string): string => {
  try {
    return new Date(iso).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "";
  }
};

const subscriptionStatusLabel = (s: string | null | undefined): string => {
  if (!s) return "No subscription";
  switch (s) {
    case "TRIALING":
      return "Trialing";
    case "ACTIVE":
      return "Active";
    case "EXPIRED":
      return "Expired";
    case "CANCELLED":
      return "Cancelled";
    default:
      return s;
  }
};

// ── Page ──────────────────────────────────────────────────────────────────

const AdminDashboard = () => {
  const [restaurants, setRestaurants] = useState<AdminRestaurant[]>([]);
  const [activity, setActivity] = useState<AdminActivity | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [notAuthorized, setNotAuthorized] = useState(false);

  const [pendingId, setPendingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  const { user } = useAuthUser();

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setPageError("");
    setNotAuthorized(false);
    setActionError("");
    try {
      const [rests, act] = await Promise.all([
        getAdminRestaurants(),
        getAdminActivity(),
      ]);
      setRestaurants(rests);
      setActivity(act);
    } catch (err) {
      const e = toAdminApiError(err);
      if (e.status === 403 || e.status === 503) {
        // 403: the caller authenticated but is not the configured admin.
        // 503: ADMIN_EMAIL is not set on the server.
        setNotAuthorized(true);
      } else {
        setPageError(e.message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const toggleStatus = async (id: string, next: "Active" | "Suspended") => {
    setPendingId(id);
    setActionError("");
    try {
      const updated = await setRestaurantStatus(id, next);
      setRestaurants((prev) =>
        prev.map((r) => (r.id === id ? updated : r)),
      );
    } catch (err) {
      setActionError(toAdminApiError(err).message);
    } finally {
      setPendingId(null);
    }
  };

  // ── Render ──────────────────────────────────────────────────────────────

  if (notAuthorized) {
    return (
      <div className="min-h-screen bg-[#fffaf5] text-slate-900">
        <div className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-24 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-amber-100 text-amber-600">
            <Lock className="h-7 w-7" />
          </span>
          <h1 className="mt-5 text-2xl font-extrabold text-slate-900">
            Admin access required
          </h1>
          <p className="mt-2 text-sm font-medium text-slate-500">
            This panel is restricted to the platform operator. Your account
            ({user?.email ?? "unknown"}) is not configured as the super
            admin on this deployment. Contact the operator or sign in with
            the configured admin email.
          </p>
          <Link
            to="/restaurant/dashboard"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
          >
            Back to restaurant app
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fffaf5] text-slate-900">
      {/* Header */}
      <header className="border-b border-orange-100 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-orange-500 text-white shadow-sm">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div>
                <h1 className="text-xl font-extrabold tracking-tight">
                  TableTap Admin
                </h1>
                <p className="text-xs font-medium text-slate-500">
                  Platform operator panel
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700">
              Signed in as {user?.email ?? "…"}
            </span>
            <button
              type="button"
              onClick={fetchAll}
              className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-orange-50"
            >
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {pageError && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
          >
            <span>{pageError}</span>
            <button
              type="button"
              onClick={fetchAll}
              className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center rounded-2xl border border-orange-100 bg-white p-16 shadow-sm">
            <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
            <span className="ml-2.5 text-sm font-semibold text-slate-500">
              Loading admin data…
            </span>
          </div>
        ) : (
          <>
            {/* ── Platform activity ─────────────────────────────────────────── */}
            {activity && (
              <section className="mb-8">
                <h2 className="text-sm font-extrabold uppercase tracking-widest text-slate-500">
                  Platform activity
                </h2>
                <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                  <ActivityCard
                    icon={Building2}
                    label="Restaurants"
                    value={activity.restaurantCount}
                    hint={`${activity.suspendedRestaurantCount} suspended`}
                  />
                  <ActivityCard
                    icon={ShieldCheck}
                    label="Active subscriptions"
                    value={activity.activeSubscriptionCount}
                    hint="paying / on trial"
                  />
                  <ActivityCard
                    icon={Subtitles}
                    label="Expired"
                    value={activity.expiredSubscriptionCount}
                    hint="needs an upgrade nudge"
                  />
                  <ActivityCard
                    icon={Users}
                    label="Orders (30d)"
                    value={activity.recentOrders30d}
                    hint="across all restaurants"
                  />
                  <ActivityCard
                    icon={Subtitles}
                    label="Revenue (30d)"
                    value={formatInr(activity.recentRevenue30d)}
                    hint="completed + in-flight"
                    wide
                  />
                  <ActivityCard
                    icon={Lock}
                    label="Admin"
                    value="env-gated"
                    hint="ADMIN_EMAIL"
                  />
                </div>
              </section>
            )}

            {/* ── Registered restaurants ──────────────────────────────────── */}
            <section>
              <h2 className="text-sm font-extrabold uppercase tracking-widest text-slate-500">
                Registered restaurants
              </h2>
              <div className="mt-3 overflow-hidden rounded-2xl border border-orange-100 bg-white shadow-sm">
                {restaurants.length === 0 ? (
                  <div className="p-10 text-center text-sm font-semibold text-slate-400">
                    No restaurants registered yet.
                  </div>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="bg-orange-50/40 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Restaurant</th>
                        <th className="px-4 py-3">Owner</th>
                        <th className="px-4 py-3">Plan</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Joined</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {restaurants.map((r) => {
                        const suspended = r.status === "Suspended";
                        const nextStatus: "Active" | "Suspended" = suspended
                          ? "Active"
                          : "Suspended";
                        const isPending = pendingId === r.id;
                        return (
                          <tr
                            key={r.id}
                            className={`border-t border-orange-50 ${suspended ? "bg-red-50/30" : ""}`}
                          >
                            <td className="px-4 py-3">
                              <div className="font-bold text-slate-900">
                                {r.name}
                              </div>
                              <div className="text-xs text-slate-400">
                                {r.slug}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-semibold text-slate-700">
                                {r.ownerName}
                              </div>
                              <div className="text-xs text-slate-400">
                                {r.ownerEmail}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {r.subscription ? (
                                <div>
                                  <span
                                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-bold ${
                                      r.subscription.status === "ACTIVE"
                                        ? "bg-emerald-50 text-emerald-700"
                                        : r.subscription.status === "TRIALING"
                                          ? "bg-amber-50 text-amber-700"
                                          : "bg-slate-100 text-slate-600"
                                    }`}
                                  >
                                    {subscriptionStatusLabel(
                                      r.subscription.status,
                                    )}
                                  </span>
                                  <div className="mt-1 text-xs text-slate-500">
                                    {r.subscription.plan.name} ·{" "}
                                    {formatInr(r.subscription.plan.priceInr)}
                                    {r.subscription.endsAt &&
                                      ` → ${formatDate(r.subscription.endsAt)}`}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-xs font-semibold text-slate-400">
                                  No subscription
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                  suspended
                                    ? "bg-red-50 text-red-700"
                                    : "bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                {r.status}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500">
                              {formatDate(r.createdAt)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => toggleStatus(r.id, nextStatus)}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                                  suspended
                                    ? "bg-emerald-500 text-white hover:bg-emerald-600"
                                    : "bg-red-50 text-red-600 hover:bg-red-100"
                                } disabled:opacity-50`}
                              >
                                {isPending ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : suspended ? (
                                  "Re-enable"
                                ) : (
                                  "Suspend"
                                )}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              {actionError && (
                <p
                  role="alert"
                  className="mt-3 text-sm font-medium text-red-600"
                >
                  {actionError}
                </p>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
};

// ── Activity card ─────────────────────────────────────────────────────────

function ActivityCard({
  icon: Icon,
  label,
  value,
  hint,
  wide,
}: {
  icon: typeof Building2;
  label: string;
  value: string | number;
  hint?: string;
  wide?: boolean;
}) {
  return (
    <article
      className={`rounded-2xl border border-orange-100 bg-white p-4 shadow-sm ${
        wide ? "col-span-2" : ""
      }`}
    >
      <div className="flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-lg bg-orange-50 text-orange-600">
          <Icon className="h-4.5 w-4.5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-slate-500">
            {label}
          </p>
          <p className="text-lg font-extrabold text-slate-900">{value}</p>
          {hint && <p className="text-[10px] text-slate-400">{hint}</p>}
        </div>
      </div>
    </article>
  );
}

export default AdminDashboard;
