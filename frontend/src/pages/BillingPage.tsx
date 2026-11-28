import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CreditCard,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import {
  changeSubscription,
  getMySubscription,
  listPlans,
  toSubscriptionApiError,
  type Plan,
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

  const [changing, setChanging] = useState<string | null>(null);
  const [changeError, setChangeError] = useState("");
  const [changeSuccess, setChangeSuccess] = useState("");
  const [gatewayNotice, setGatewayNotice] = useState("");

  const fetchAll = useCallback(() => {
    setLoading(true);
    setPageError("");
    Promise.all([listPlans(), getMySubscription()])
      .then(([planData, subData]) => {
        setPlans(planData);
        setSubscription(subData);
      })
      .catch((err) => setPageError(toSubscriptionApiError(err).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleChangePlan = async (plan: Plan) => {
    // No-op when the user is already on this plan.
    if (subscription && plan.key === subscription.planKey) return;

    setChanging(plan.key);
    setChangeError("");
    setChangeSuccess("");
    setGatewayNotice("");

    try {
      const updated = await changeSubscription(plan.key);
      setSubscription(updated);
      setChangeSuccess(`Plan updated to ${plan.name}.`);
    } catch (err) {
      const apiErr = toSubscriptionApiError(err);
      if (apiErr.status === 501) {
        // Backend explicitly told us payments are not wired up. Surface that
        // clearly instead of silently failing.
        setGatewayNotice(
          "Payment gateway not connected. Plan change was not applied — connect a payment provider first.",
        );
      } else {
        setChangeError(apiErr.message);
      }
    } finally {
      setChanging(null);
    }
  };

  const handleManageBilling = async () => {
    // "Manage Billing" is a read-only summary of the current subscription.
    // Refresh from the backend so the displayed values are always current.
    try {
      const sub = await getMySubscription();
      setSubscription(sub);
      setChangeSuccess("Billing details refreshed.");
      setChangeError("");
      setGatewayNotice("");
    } catch (err) {
      setChangeError(toSubscriptionApiError(err).message);
    }
  };

  const currentPlanData = plans.find(
    (plan) => plan.key === subscription?.planKey,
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
                    <CreditCard className="h-4 w-4 text-slate-400" />
                    <span className="text-slate-500">
                      Next billing:{" "}
                      <span className="font-bold text-slate-900">
                        {nextBillingDate}
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Feature list for current plan (from the catalog when possible) */}
              {currentPlanData && (
                <ul className="space-y-2">
                  <li className="text-sm text-slate-700">
                    {currentPlanData.tagline}
                  </li>
                  {currentPlanData.maxTables !== null && (
                    <li className="flex items-center gap-2 text-sm text-slate-700">
                      <Check
                        className="h-4 w-4 shrink-0 text-orange-500"
                        strokeWidth={2}
                      />
                      Up to {currentPlanData.maxTables} tables
                    </li>
                  )}
                  {currentPlanData.maxMenuItems !== null && (
                    <li className="flex items-center gap-2 text-sm text-slate-700">
                      <Check
                        className="h-4 w-4 shrink-0 text-orange-500"
                        strokeWidth={2}
                      />
                      Up to {currentPlanData.maxMenuItems} menu items
                    </li>
                  )}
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

            {/* Feedback for the last plan change / manage action */}
            {changeSuccess && (
              <p className="mt-4 text-xs font-medium text-emerald-600">
                {changeSuccess}
              </p>
            )}
            {changeError && (
              <p className="mt-4 text-xs font-medium text-red-600">
                {changeError}
              </p>
            )}
            {gatewayNotice && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{gatewayNotice}</span>
              </div>
            )}

            <p className="mt-4 text-xs text-slate-400">
              Payment processing is not yet active. Your plan will be charged
              after the payment gateway is connected.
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
                      {plan.maxTables !== null && (
                        <li className="flex items-center gap-2 text-sm text-slate-700">
                          <Check
                            className="h-4 w-4 shrink-0 text-orange-500"
                            strokeWidth={2}
                          />
                          Up to {plan.maxTables} tables
                        </li>
                      )}
                      {plan.maxMenuItems !== null && (
                        <li className="flex items-center gap-2 text-sm text-slate-700">
                          <Check
                            className="h-4 w-4 shrink-0 text-orange-500"
                            strokeWidth={2}
                          />
                          Up to {plan.maxMenuItems} menu items
                        </li>
                      )}
                    </ul>

                    <button
                      type="button"
                      onClick={() => handleChangePlan(plan)}
                      disabled={
                        isCurrent || changing !== null
                      }
                      className={`mt-5 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold transition ${
                        isCurrent
                          ? "cursor-default border border-slate-200 bg-slate-50 text-slate-500"
                          : plan.key === "BASIC"
                            ? "bg-orange-500 text-white shadow-lg shadow-orange-200 hover:bg-orange-600 disabled:opacity-50"
                            : "border border-orange-200 text-slate-700 hover:bg-orange-50 disabled:opacity-50"
                      }`}
                    >
                      {changing === plan.key ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Switching...
                        </>
                      ) : isCurrent ? (
                        "Current Plan"
                      ) : price > (subscription?.priceInr ?? 0) ? (
                        "Upgrade"
                      ) : (
                        "Switch"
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
