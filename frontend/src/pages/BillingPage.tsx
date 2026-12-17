import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  CreditCard,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import {
  getMySubscription,
  listPlans,
  requestPlanChange,
  getMyPlanChangeRequests,
  toSubscriptionApiError,
  type Plan,
  type PlanChangeRequest,
  type SubscriptionView,
} from "../services/subscriptionApi";

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * Map a backend plan key to a display name. The catalog keys are
 * FREE_TRIAL / BASIC / PRO; the UI historically labelled the free tier as
 * "FREE". This keeps the display consistent with the previous BillingPage
 * without leaking the internal key.
 */
const planDisplayName = (key: string): string =>
  key === "FREE_TRIAL" ? "FREE" : key.toUpperCase();

const formatInr = (n: number): string =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

// ── Page ──────────────────────────────────────────────────────────────────

const BillingPage = () => {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");

  const [requesting, setRequesting] = useState<string | null>(null);
  const [requestError, setRequestError] = useState("");
  const [requestSuccess, setRequestSuccess] = useState("");
  const [pendingRequests, setPendingRequests] = useState<PlanChangeRequest[]>([]);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setPageError("");
    try {
      // getMySubscription resolves to null when the restaurant has no
      // subscription assigned yet (HTTP 200, `data: null`), which is a
      // normal state — not an error. Genuine failures (401, restaurant
      // not found, 500) still reject and are shown via pageError below.
      const [planData, requests, subData] = await Promise.all([
        listPlans(),
        getMyPlanChangeRequests(),
        getMySubscription(),
      ]);
      setPlans(planData);
      setSubscription(subData);
      setPendingRequests(requests);
    } catch (err) {
      setPageError(toSubscriptionApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Inline async boundary: state is set only after the requests resolve.
    let active = true;
    (async () => {
      try {
        const [planData, requests, subData] = await Promise.all([
          listPlans(),
          getMyPlanChangeRequests(),
          getMySubscription(),
        ]);
        if (!active) return;
        setPlans(planData);
        setSubscription(subData);
        setPendingRequests(requests);
      } catch (err) {
        if (active) setPageError(toSubscriptionApiError(err).message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleRequestPlanChange = async (plan: Plan) => {
    // No-op when the user is already on this plan.
    if (subscription && plan.key === subscription.planKey) return;

    // A paid plan can never be activated directly by the owner — this only
    // records a PENDING request for the super admin to review. Block when a
    // request is already pending for this restaurant.
    const alreadyPending = pendingRequests.some(
      (r) => r.status === "PENDING",
    );
    if (alreadyPending) {
      setRequestError(
        "You already have a pending plan change request. Wait for the operator to review it.",
      );
      return;
    }

    setRequesting(plan.key);
    setRequestError("");
    setRequestSuccess("");

    try {
      await requestPlanChange(plan.key, null);
      setRequestSuccess(
        `Request to switch to ${plan.name} submitted. The operator will verify your payment and activate the plan.`,
      );
      // Refresh so the pending request shows up in the requests list.
      const requests = await getMyPlanChangeRequests();
      setPendingRequests(requests);
    } catch (err) {
      const apiErr = toSubscriptionApiError(err);
      if (apiErr.status === 409) {
        setRequestError(
          "A plan change request is already pending for your restaurant.",
        );
      } else {
        setRequestError(apiErr.message);
      }
    } finally {
      setRequesting(null);
    }
  };

  const handleManageBilling = async () => {
    // "Manage Billing" is a read-only summary of the current subscription.
    // Refresh from the backend so the displayed values are always current.
    try {
      // A null subscription is a normal state (restaurant exists, no plan
      // assigned yet), not an error — surface it as info, not a failure.
      const sub = await getMySubscription();
      setSubscription(sub);
      setRequestSuccess(
        sub ? "Billing details refreshed." : "No subscription is currently assigned.",
      );
      setRequestError("");
    } catch (err) {
      setRequestError(toSubscriptionApiError(err).message);
    }
  };

  const currentPlanData = plans.find(
    (plan) => plan.key === subscription?.planKey,
  );

  const hasPendingRequest = pendingRequests.some(
    (r) => r.status === "PENDING",
  );

  // Compute the next-billing date from the subscription's endsAt (or startsAt
  // if no endsAt), defaulting to today + 30 days when there is no
  // subscription data yet.
  // Next-billing date: derived purely from the stored subscription
  // timestamps (no impure `Date.now` / `new Date()` calls) so it is safe
  // under strict React render rules. Shows the subscription's endsAt when
  // it is in the future, otherwise "—".
  const nextBillingDate = useMemo(() => {
    if (!subscription) return "—";
    if (!subscription.endsAt) return "—";
    const ref = new Date(subscription.endsAt);
    if (Number.isNaN(ref.getTime())) return "—";
    return ref.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }, [subscription]);

  const isPaidPlan =
    subscription?.status === "ACTIVE" &&
    subscription.priceInr > 0;

  const statusLabel = (() => {
    if (!subscription) return "—";
    switch (subscription.status) {
      case "TRIALING":
        return "Trialing";
      case "ACTIVE":
        return isPaidPlan ? "Active" : "Free";
      case "EXPIRED":
        return "Expired";
      case "CANCELLED":
        return "Cancelled";
      default:
        return subscription.status;
    }
  })();

  return (
    <>
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
          Billing
        </h1>
        <p className="mt-1 text-base text-slate-600">
          Manage your subscription and billing details
        </p>
      </div>

      {/* Loading state */}
      {loading ? (
        <div className="mt-8 flex items-center justify-center rounded-2xl border border-orange-100 bg-white p-12 shadow-sm">
          <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
          <span className="ml-2.5 text-sm font-semibold text-slate-500">
            Loading billing details...
          </span>
        </div>
      ) : pageError ? (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={fetchAll}
            className="ml-4 rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {/* Current plan card */}
          <section className="mt-6 rounded-2xl border-2 border-orange-300 bg-white p-6 shadow-lg shadow-orange-100 sm:p-8">
            <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <span className="inline-flex items-center gap-2 rounded-full bg-orange-100 px-4 py-1.5 text-sm font-extrabold text-orange-700">
                  <ShieldCheck className="h-4 w-4" />
                  Current Plan:{" "}
                  {subscription
                    ? planDisplayName(subscription.planKey)
                    : "—"}
                </span>

                <div className="mt-4 flex items-baseline gap-1.5">
                  <span className="text-4xl font-extrabold tracking-tight text-slate-900">
                    {subscription
                      ? formatInr(subscription.priceInr)
                      : "—"}
                  </span>
                  <span className="text-base font-medium text-slate-500">
                    /month
                  </span>
                </div>

                <div className="mt-4 flex flex-wrap gap-4 text-sm">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        subscription?.status === "EXPIRED" ||
                        subscription?.status === "CANCELLED"
                          ? "bg-red-500"
                          : "bg-emerald-500"
                      }`}
                    />
                    <span className="font-semibold text-slate-700">
                      {statusLabel}
                    </span>
                  </div>
                  {subscription?.trialDaysRemaining != null &&
                  subscription.trialDaysRemaining > 0 && (
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-amber-400" />
                      <span className="text-slate-500">
                        {subscription.trialDaysRemaining} trial days left
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-slate-400" />
                    <span className="text-slate-500">
                      Started:{" "}
                      <span className="font-bold text-slate-900">
                        {subscription?.startsAt
                          ? new Date(subscription.startsAt).toLocaleDateString(
                              "en-IN",
                              { day: "numeric", month: "short", year: "numeric" },
                            )
                          : "—"}
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CreditCard className="h-4 w-4 text-slate-400" />
                    <span className="text-slate-500">
                      Next billing:{" "}
                      <span className="font-bold text-slate-900">
                        {nextBillingDate}
                      </span>
                    </span>
                  </div>
                </div>
                {!subscription && (
                  <div className="mt-4">
                    <p className="text-sm font-medium text-slate-600">
                      No subscription is currently assigned.
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      Contact the Super Admin for plan assignment.
                    </p>
                  </div>
                )}
              </div>

              {/* Feature list for current plan (from the catalog when possible) */}
              {currentPlanData && (
                <ul className="space-y-2">
                  <li className="text-sm text-slate-700">
                    {currentPlanData.tagline}
                  </li>
                  <li className="flex items-center gap-2 text-sm text-slate-700">
                    <Check
                      className="h-4 w-4 shrink-0 text-orange-500"
                      strokeWidth={2}
                    />
                    {currentPlanData.maxTables !== null
                      ? `Up to ${currentPlanData.maxTables} tables`
                      : "Unlimited tables"}
                  </li>
                  <li className="flex items-center gap-2 text-sm text-slate-700">
                    <Check
                      className="h-4 w-4 shrink-0 text-orange-500"
                      strokeWidth={2}
                    />
                    {currentPlanData.maxMenuItems !== null
                      ? `Up to ${currentPlanData.maxMenuItems} menu items`
                      : "Unlimited menu items"}
                  </li>
                </ul>
              )}
            </div>

            <div className="mt-6 flex flex-col gap-3 border-t border-orange-100 pt-5 sm:flex-row">
              <button
                type="button"
                onClick={() => {
                  // Scroll to the plans grid for the user to pick one.
                  document
                    .getElementById("all-plans")
                    ?.scrollIntoView({ behavior: "smooth" });
                }}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
              >
                Upgrade Plan
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleManageBilling}
                disabled={!subscription}
                className="inline-flex items-center justify-center rounded-xl border border-orange-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Manage Billing
              </button>
            </div>

            {/* Feedback for the last plan request / manage action */}
            {requestSuccess && (
              <p className="mt-4 text-xs font-medium text-emerald-600">
                {requestSuccess}
              </p>
            )}
            {requestError && (
              <p className="mt-4 text-xs font-medium text-red-600">
                {requestError}
              </p>
            )}

            {/* Pending plan-change requests for this restaurant */}
            {pendingRequests.length > 0 && (
              <div className="mt-5 rounded-xl border border-orange-100 bg-orange-50 p-4">
                <h3 className="text-xs font-extrabold uppercase tracking-widest text-orange-600 mb-2">
                  Your plan change requests
                </h3>
                <ul className="space-y-2 text-sm">
                  {pendingRequests.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-700">
                          {r.plan.name}
                        </span>{" "}
                        <span className="text-xs text-slate-500">
                          {formatInr(r.plan.priceInr)}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${
                          r.status === "PENDING"
                            ? "bg-amber-100 text-amber-700"
                            : r.status === "APPROVED"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-red-100 text-red-700"
                        }`}
                      >
                        {r.status === "PENDING"
                          ? "Pending approval"
                          : r.status === "APPROVED"
                            ? "Approved"
                            : "Rejected"}
                      </span>
                    </li>
                  ))}
                </ul>
                {pendingRequests.some((r) => r.status === "PENDING") && (
                  <p className="mt-2 text-xs text-slate-500">
                    A paid plan is not activated until the super admin approves
                    your request and verifies your payment.
                  </p>
                )}
              </div>
            )}

            <p className="mt-4 text-xs text-slate-400">
              Payments are received externally (cash / bank transfer) and
              verified manually by the platform operator. No online payment is
              processed by TableTap.
            </p>
          </section>

          {/* All plans comparison */}
          <div id="all-plans" className="mt-8">
            <h2 className="text-lg font-extrabold text-slate-900">
              All Plans
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
              {plans.map((plan) => {
                const isCurrent =
                  subscription?.planKey === plan.key;
                const price = plan.priceInr;
                return (
                  <article
                    key={plan.id}
                    className={`relative flex flex-col rounded-2xl border bg-white p-6 shadow-sm transition hover:shadow-md ${
                      plan.key === "BASIC"
                        ? "border-orange-400 ring-2 ring-orange-100"
                        : "border-orange-100"
                    }`}
                  >
                    {plan.key === "BASIC" && (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-orange-500 px-4 py-1 text-xs font-bold text-white">
                        Most Popular
                      </span>
                    )}

                    <h3 className="text-sm font-extrabold uppercase tracking-widest text-orange-500">
                      {planDisplayName(plan.key)}
                    </h3>
                    <div className="mt-3 flex items-baseline gap-1">
                      <span className="text-3xl font-extrabold text-slate-900">
                        {formatInr(price)}
                      </span>
                      <span className="text-sm font-medium text-slate-500">
                        /month
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-slate-500">
                      {plan.tagline}
                    </p>

                    <ul className="mt-4 flex-1 space-y-2">
                      <li className="flex items-center gap-2 text-sm text-slate-700">
                        <Check
                          className="h-4 w-4 shrink-0 text-orange-500"
                          strokeWidth={2}
                        />
                        {plan.maxTables !== null
                          ? `Up to ${plan.maxTables} tables`
                          : "Unlimited tables"}
                      </li>
                      <li className="flex items-center gap-2 text-sm text-slate-700">
                        <Check
                          className="h-4 w-4 shrink-0 text-orange-500"
                          strokeWidth={2}
                        />
                        {plan.maxMenuItems !== null
                          ? `Up to ${plan.maxMenuItems} menu items`
                          : "Unlimited menu items"}
                      </li>
                    </ul>

                    <button
                      type="button"
                      onClick={() => handleRequestPlanChange(plan)}
                      disabled={
                        isCurrent ||
                        requesting !== null ||
                        hasPendingRequest
                      }
                      className={`mt-5 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold transition ${
                        isCurrent
                          ? "cursor-default border border-slate-200 bg-slate-50 text-slate-500"
                          : plan.key === "BASIC"
                            ? "bg-orange-500 text-white shadow-lg shadow-orange-200 hover:bg-orange-600 disabled:opacity-50"
                            : "border border-orange-200 text-slate-700 hover:bg-orange-50 disabled:opacity-50"
                      }`}
                    >
                      {requesting === plan.key ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Requesting…
                        </>
                      ) : isCurrent ? (
                        "Current Plan"
                      ) : price > (subscription?.priceInr ?? 0) ? (
                        "Request upgrade"
                      ) : (
                        "Request switch"
                      )}
                    </button>
                  </article>
                );
              })}
            </div>
          </div>
        </>
      )}
    </>
  );
};

export default BillingPage;
