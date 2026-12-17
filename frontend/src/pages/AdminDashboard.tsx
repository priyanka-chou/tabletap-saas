import { useCallback, useEffect, useRef, useState } from "react";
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
  assignRestaurantPlan,
  getPlanChangeRequests,
  approvePlanChangeRequest,
  rejectPlanChangeRequest,
  toAdminApiError,
  type AdminActivity,
  type AdminRestaurant,
  type AdminPlanChangeRequest,
} from "../services/adminApi";
import { listPlans, type Plan } from "../services/subscriptionApi";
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
 *   - Suspend / re-enable a restaurant (suspend asks for confirmation,
 *     server-side enforced).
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

  // Search / filter / pagination state
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | "Active" | "Suspended">("All");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<{
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  } | null>(null);

  const [pendingId, setPendingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  // Monotonic sequence for fetchAll: only the most recently issued request
  // may write state, so a slow earlier response can never overwrite newer
  // search/filter/pagination results.
  const fetchSeqRef = useRef(0);

  const [planChangeRequests, setPlanChangeRequests] =
    useState<AdminPlanChangeRequest[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [assigningPlan, setAssigningPlan] = useState<string | null>(null);
  const [planForRestaurant, setPlanForRestaurant] = useState<
    Record<string, string>
  >({});
  const [reviewingRequest, setReviewingRequest] = useState<string | null>(null);
  const [assignError, setAssignError] = useState("");
  const [reviewError, setReviewError] = useState("");

  const { user } = useAuthUser();

  const fetchAll = useCallback(async () => {
    // Claim the next sequence number up front: if another fetch starts
    // while this one is in flight, this request becomes stale and its
    // results (success or failure) are discarded below.
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setPageError("");
    setNotAuthorized(false);
    setActionError("");
    setActionSuccess("");
    try {
      const [rests, act, requests, planCatalog] = await Promise.all([
        getAdminRestaurants({
          search: debouncedSearch,
          status: statusFilter === "All" ? undefined : statusFilter,
          page,
          limit: 20,
        }),
        getAdminActivity(),
        getPlanChangeRequests("PENDING"),
        listPlans(),
      ]);
      if (seq !== fetchSeqRef.current) return;
      setRestaurants(rests.restaurants);
      setPagination({
        total: rests.total,
        page: rests.page,
        limit: rests.limit,
        totalPages: rests.totalPages,
      });
      setActivity(act);
      setPlanChangeRequests(requests);
      setPlans(planCatalog);
      // Clamp the page if it fell beyond the last page (e.g. the last row
      // of the last page was just suspended under a status filter, or a
      // refresh happened after the total shrank). Setting the page here
      // re-triggers this fetch for the corrected page.
      if (rests.totalPages === 0) {
        if (page !== 1) setPage(1);
      } else if (page > rests.totalPages) {
        setPage(rests.totalPages);
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      const e = toAdminApiError(err);
      if (e.status === 403 || e.status === 503) {
        // 403: the caller authenticated but is not the configured admin.
        // 503: ADMIN_EMAIL is not set on the server.
        setNotAuthorized(true);
      } else {
        setPageError(e.message);
      }
    } finally {
      // Only the newest request owns the loading flag; a stale request
      // finishing must not hide the newer request's spinner.
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, statusFilter, page]);

  // Debounce search input so we don't hit the API on every keystroke.
  // Resetting the page here (batched with the debounced value) means the
  // single resulting fetch already requests page 1 with the new search —
  // no intermediate fetch for the old term on page 1.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    // Inline copy of fetchAll's request logic: the first state write happens
    // after the awaited requests, never synchronously in the effect body.
    const seq = ++fetchSeqRef.current;
    (async () => {
      try {
        const [rests, act, requests, planCatalog] = await Promise.all([
          getAdminRestaurants({
            search: debouncedSearch,
            status: statusFilter === "All" ? undefined : statusFilter,
            page,
            limit: 20,
          }),
          getAdminActivity(),
          getPlanChangeRequests("PENDING"),
          listPlans(),
        ]);
        if (seq !== fetchSeqRef.current) return;
        setRestaurants(rests.restaurants);
        setPagination({
          total: rests.total,
          page: rests.page,
          limit: rests.limit,
          totalPages: rests.totalPages,
        });
        setActivity(act);
        setPlanChangeRequests(requests);
        setPlans(planCatalog);
        if (rests.totalPages === 0) {
          if (page !== 1) setPage(1);
        } else if (page > rests.totalPages) {
          setPage(rests.totalPages);
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        const e = toAdminApiError(err);
        if (e.status === 403 || e.status === 503) {
          setNotAuthorized(true);
        } else {
          setPageError(e.message);
        }
      } finally {
        if (seq === fetchSeqRef.current) setLoading(false);
      }
    })();
  }, [debouncedSearch, statusFilter, page]);

  const toggleStatus = async (id: string, next: "Active" | "Suspended") => {
    setPendingId(id);
    setActionError("");
    setActionSuccess("");
    try {
      const updated = await setRestaurantStatus(id, next);
      if (statusFilter !== "All") {
        // The row's status no longer matches the active filter, so an
        // in-place update would strand it in the wrong list with a stale
        // total. Refetch the current page/filter instead (fetchAll also
        // clamps the page if this removed the last row of the last page).
        await fetchAll();
      } else {
        setRestaurants((prev) =>
          prev.map((r) => (r.id === id ? updated : r)),
        );
      }
      setActionSuccess(
        next === "Suspended"
          ? `${updated.name} has been suspended. The owner is now blocked from signing in.`
          : `${updated.name} has been re-enabled.`,
      );
    } catch (err) {
      setActionError(toAdminApiError(err).message);
    } finally {
      setPendingId(null);
    }
  };

  // ── Plan assignment (direct manual activation by the super admin) ──────

  const handlePlanSelect = (restaurantId: string, planKey: string) => {
    setPlanForRestaurant((prev) => ({ ...prev, [restaurantId]: planKey }));
    setAssignError("");
  };

  const handleAssignPlan = async (restaurantId: string) => {
    const planKey = planForRestaurant[restaurantId];
    if (!planKey) return;
    setAssigningPlan(restaurantId);
    setAssignError("");
    try {
      await assignRestaurantPlan(restaurantId, planKey);
      setPlanForRestaurant((prev) => {
        const next = { ...prev };
        delete next[restaurantId];
        return next;
      });
      // Refresh restaurants so the new plan shows in the table.
      await fetchAll();
    } catch (err) {
      setAssignError(toAdminApiError(err).message);
    } finally {
      setAssigningPlan(null);
    }
  };

  // ── Plan change request review (approve / reject) ──────────────────────

  const handleApproveRequest = async (requestId: string) => {
    setReviewingRequest(requestId);
    setReviewError("");
    try {
      await approvePlanChangeRequest(requestId);
      await fetchAll();
    } catch (err) {
      setReviewError(toAdminApiError(err).message);
    } finally {
      setReviewingRequest(null);
    }
  };

  const handleRejectRequest = async (requestId: string) => {
    const reason = window.prompt("Enter a rejection reason:");
    if (!reason) return;
    setReviewingRequest(requestId);
    setReviewError("");
    try {
      await rejectPlanChangeRequest(requestId, reason);
      await fetchAll();
    } catch (err) {
      setReviewError(toAdminApiError(err).message);
    } finally {
      setReviewingRequest(null);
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
        {assignError && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
          >
            <span>{assignError}</span>
            <button
              type="button"
              onClick={() => setAssignError("")}
              className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* The sections below stay mounted while loading (only their
            contents show inline spinners) so the search input / status
            filter never unmount and lose focus mid-typing. */}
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
                    value={activity.adminConfigured ? "Configured" : "Not configured"}
                    hint="ADMIN_EMAIL env-gated"
                  />
                </div>
              </section>
            )}

            {/* ── Registered restaurants ──────────────────────────────────── */}
            <section>
              <h2 className="text-sm font-extrabold uppercase tracking-widest text-slate-500">
                Registered restaurants
              </h2>
              <div className="mt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="flex items-center gap-2">
                  <input
                    type="search"
                    placeholder="Search by name, slug, or owner…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-sm text-slate-900 outline-none focus:border-orange-400 focus:ring-1 focus:ring-orange-400"
                  />
                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      // Reset the page in the same batched update so the
                      // fetch that follows already requests page 1 with
                      // the new filter (no stale-page intermediate fetch).
                      setStatusFilter(
                        e.target.value as "All" | "Active" | "Suspended",
                      );
                      setPage(1);
                    }}
                    className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-sm text-slate-900 outline-none focus:border-orange-400 focus:ring-1 focus:ring-orange-400"
                  >
                    <option value="All">All statuses</option>
                    <option value="Active">Active</option>
                    <option value="Suspended">Suspended</option>
                  </select>
                  {loading && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Loading…
                    </span>
                  )}
                </div>
                {pagination &&
                  (pagination.total === 0 ? (
                    <p className="text-xs text-slate-500">
                      Showing{" "}
                      <span className="font-semibold text-slate-900">0</span>{" "}
                      of{" "}
                      <span className="font-semibold text-slate-900">0</span>{" "}
                      restaurants
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Showing{" "}
                      <span className="font-semibold text-slate-900">
                        {Math.min(
                          (pagination.page - 1) * pagination.limit + 1,
                          pagination.total,
                        )}
                      </span>{" "}
                      to{" "}
                      <span className="font-semibold text-slate-900">
                        {Math.min(
                          pagination.page * pagination.limit,
                          pagination.total,
                        )}
                      </span>{" "}
                      of{" "}
                      <span className="font-semibold text-slate-900">
                        {pagination.total}
                      </span>{" "}
                      restaurants
                    </p>
                  ))}
              </div>
              <div className="mt-3 overflow-hidden rounded-2xl border border-orange-100 bg-white shadow-sm">
                {loading && restaurants.length === 0 ? (
                  <div className="flex items-center justify-center p-10">
                    <Loader2 className="h-5 w-5 animate-spin text-orange-500" />
                    <span className="ml-2.5 text-sm font-semibold text-slate-500">
                      Loading restaurants…
                    </span>
                  </div>
                ) : restaurants.length === 0 ? (
                  <div className="p-10 text-center text-sm font-semibold text-slate-400">
                    {search || statusFilter !== "All"
                      ? "No restaurants match your search or filter."
                      : "No restaurants registered yet."}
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
                              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:gap-2">
                                <select
                                  value={planForRestaurant[r.id] ?? ""}
                                  onChange={(e) =>
                                    handlePlanSelect(r.id, e.target.value)
                                  }
                                  disabled={
                                    assigningPlan === r.id || isPending
                                  }
                                  className="rounded-lg border border-orange-200 bg-white px-2.5 py-1 text-xs text-slate-700 outline-none focus:border-orange-400 focus:ring-1 focus:ring-orange-400 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <option value="">Change plan</option>
                                  {plans.map((plan) => (
                                    <option key={plan.id} value={plan.key}>
                                      {plan.name} — {formatInr(plan.priceInr)}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={
                                    !planForRestaurant[r.id] ||
                                    assigningPlan === r.id ||
                                    isPending
                                  }
                                  onClick={() => handleAssignPlan(r.id)}
                                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                                    assigningPlan === r.id
                                      ? "bg-orange-200 text-slate-500"
                                      : "bg-orange-500 text-white shadow-lg shadow-orange-200 hover:bg-orange-600"
                                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                                >
                                  {assigningPlan === r.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    "Apply"
                                  )}
                                </button>
                              </div>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => {
                                  // Suspending immediately blocks the owner
                                  // from signing in, so confirm first.
                                  // Re-enabling is non-destructive and
                                  // keeps the one-click behavior.
                                  if (
                                    nextStatus === "Suspended" &&
                                    !window.confirm(
                                      `Suspend ${r.name}? The owner will be blocked from signing in and using TableTap immediately.`,
                                    )
                                  ) {
                                    return;
                                  }
                                  toggleStatus(r.id, nextStatus);
                                }}
                                className={`mt-1.5 sm:mt-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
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
              {pagination && pagination.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between gap-4">
                  <button
                    type="button"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage(page - 1)}
                    className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-orange-50"
                  >
                    Prev
                  </button>
                  <span className="text-xs text-slate-500">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= pagination.totalPages || loading}
                    onClick={() => setPage(page + 1)}
                    className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-orange-50"
                  >
                    Next
                  </button>
                </div>
              )}
              {actionSuccess && (
                <p
                  role="status"
                  className="mt-3 text-sm font-medium text-emerald-600"
                >
                  {actionSuccess}
                </p>
              )}
              {actionError && (
                <p
                  role="alert"
                  className="mt-3 text-sm font-medium text-red-600"
                >
                  {actionError}
                </p>
              )}
            </section>

            {/* ── Plan change requests (pending owner requests) ──────────── */}
            <section className="mb-8">
              <h2 className="text-sm font-extrabold uppercase tracking-widest text-slate-500">
                Plan change requests
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Owners request plan changes (with a payment reference) from
                Checkout/Billing. Review, verify the payment externally, then
                approve or reject.
              </p>

              {reviewError && (
                <p className="mt-3 text-sm font-medium text-red-600">
                  {reviewError}
                </p>
              )}

              {loading && planChangeRequests.length === 0 ? (
                <div className="mt-4 flex items-center justify-center p-6">
                  <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
                  <span className="ml-2 text-sm font-semibold text-slate-500">
                    Loading plan change requests…
                  </span>
                </div>
              ) : planChangeRequests.length === 0 ? (
                <div className="mt-4 p-6 rounded-xl border border-orange-100 bg-orange-50/50 text-center">
                  <span className="text-sm font-semibold text-slate-500">
                    No pending plan change requests.
                  </span>
                </div>
              ) : (
                <div className="mt-4 overflow-hidden rounded-xl border border-orange-100 bg-white shadow-sm">
                  <table className="w-full text-sm">
                    <thead className="bg-orange-50/40 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Restaurant</th>
                        <th className="px-4 py-3">Owner</th>
                        <th className="px-4 py-3">Requested plan</th>
                        <th className="px-4 py-3">Price</th>
                        <th className="px-4 py-3">Payment reference</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {planChangeRequests.map((r) => {
                        const isReviewing = reviewingRequest === r.id;
                        return (
                          <tr
                            key={r.id}
                            className="border-t border-orange-50"
                          >
                            <td className="px-4 py-3">
                              <div className="font-semibold text-slate-900">
                                {r.restaurant.name}
                              </div>
                              <div className="text-xs text-slate-400">
                                {r.restaurant.slug}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-semibold text-slate-700">
                                {r.plan.name}
                              </div>
                              <div className="text-xs text-slate-500">
                                Requested {new Date(
                                  r.createdAt,
                                ).toLocaleDateString("en-IN", {
                                  day: "numeric",
                                  month: "short",
                                })}
                              </div>
                            </td>
                            <td className="px-4 py-3">{r.plan.name}</td>
                            <td className="px-4 py-3">
                              {formatInr(r.plan.priceInr)}
                            </td>
                            <td className="px-4 py-3">
                              <span className="text-xs text-slate-500">
                                {r.paymentReference ?? "—"}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={isReviewing}
                                  onClick={() => handleApproveRequest(r.id)}
                                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                                    isReviewing
                                      ? "bg-emerald-100 text-emerald-500"
                                      : "bg-emerald-500 text-white shadow-lg shadow-emerald-200 hover:bg-emerald-600"
                                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                                >
                                  {isReviewing ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    "Approve"
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isReviewing}
                                  onClick={() => handleRejectRequest(r.id)}
                                  className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  Reject
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
        </>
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
