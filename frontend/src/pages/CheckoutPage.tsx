import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import {
  listPlans,
  requestPlanChange,
  toSubscriptionApiError,
  type Plan,
  type PlanChangeRequest,
} from "../services/subscriptionApi";

const formatInr = (n: number): string =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

const planPeriod = (plan: Plan): string => {
  if (plan.key === "FREE_TRIAL") return "14-day trial";
  return "/ month";
};

const planFeatures = (plan: Plan): string[] => {
  const features: string[] = [];
  features.push(
    plan.maxTables !== null ? `Up to ${plan.maxTables} tables` : "Unlimited tables",
  );
  features.push(
    plan.maxMenuItems !== null
      ? `Up to ${plan.maxMenuItems} menu items`
      : "Unlimited menu items",
  );
  return features;
};

const CheckoutPage = () => {
  const [searchParams] = useSearchParams();
  const planParam = searchParams.get("plan");

  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState("");
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState("");

  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [submittedRequest, setSubmittedRequest] =
    useState<PlanChangeRequest | null>(null);

  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId);
  const isPaid = selectedPlan ? selectedPlan.priceInr > 0 : false;

  // Fetch the plan catalog dynamically from the backend. Prices are never
  // hardcoded here — they come from the seeded plans table.
  const fetchPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError("");
    try {
      const planData = await listPlans();
      setPlans(planData);

      // Pre-select the plan from the ?plan query param when it matches a
      // catalog key, otherwise the first paid plan (or the first plan).
      const byKey = planData.find(
        (p) => p.key.toUpperCase() === (planParam ?? "").toUpperCase(),
      );
      setSelectedPlanId(
        byKey
          ? byKey.id
          : planData.find((p) => p.priceInr > 0)?.id ?? planData[0]?.id ?? null,
      );
    } catch (err) {
      setPlansError(toSubscriptionApiError(err).message);
    } finally {
      setPlansLoading(false);
    }
  }, [planParam]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const planData = await listPlans();
        if (!active) return;
        setPlans(planData);
        const byKey = planData.find(
          (p) => p.key.toUpperCase() === (planParam ?? "").toUpperCase(),
        );
        setSelectedPlanId(
          byKey
            ? byKey.id
            : planData.find((p) => p.priceInr > 0)?.id ?? planData[0]?.id ?? null,
        );
      } catch (err) {
        if (active) setPlansError(toSubscriptionApiError(err).message);
      } finally {
        if (active) setPlansLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [planParam]);

  // If the plan is missing or invalid and we have no catalog to fall back
  // on, send the user back to signup (not a broken page). Guarded by
  // !plansLoading: on the first render plans is still empty with no error,
  // which must show the loading state below, not redirect.
  if (!plansLoading && plans.length === 0 && plansError === "") {
    return <Navigate to="/signup" replace />;
  }

  const handleSelect = (plan: Plan) => {
    setSelectedPlanId(plan.id);
    setRequestError("");
  };

  const handleRequestPlan = async () => {
    if (!selectedPlan) return;
    setRequesting(true);
    setRequestError("");
    try {
      const request = await requestPlanChange(
        selectedPlan.key,
        paymentReference.trim() || null,
      );
      setSubmittedRequest(request);
    } catch (err) {
      setRequestError(toSubscriptionApiError(err).message);
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#fffaf5] px-4 py-10 sm:px-6">
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-orange-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-amber-200/40 blur-3xl" />

      <main className="relative w-full max-w-lg">
        <div className="mb-6 flex justify-center">
          <Link to="/" className="flex items-center gap-3" aria-label="TableTap home">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-orange-500 text-white shadow-sm">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <span className="text-xl font-extrabold text-slate-900">
              Table<span className="text-orange-500">Tap</span>
            </span>
          </Link>
        </div>

        {/* Loading */}
        {plansLoading ? (
          <div className="mt-8 flex items-center justify-center rounded-2xl border border-orange-100 bg-white p-12 shadow-sm">
            <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
            <span className="ml-2.5 text-sm font-semibold text-slate-500">
              Loading plans…
            </span>
          </div>
        ) : plansError ? (
          <div
            role="alert"
            className="mt-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
          >
            <span>{plansError}</span>
            <button
              type="button"
              onClick={fetchPlans}
              className="ml-4 rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        ) : submittedRequest ? (
          /* ── Success / confirmation ── */
          <section
            aria-label="Request submitted"
            className="rounded-2xl border border-orange-100 bg-white p-6 shadow-sm sm:p-8"
          >
            <div className="mb-6">
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-4 py-1.5 text-sm font-extrabold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                Request submitted
              </span>
              <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Plan change requested
              </h1>
              <p className="mt-2 text-sm text-slate-500">
                Your request is awaiting review by the platform operator.
              </p>
            </div>

            <div className="rounded-xl border border-orange-100 bg-orange-50/50 p-4">
              <dl className="space-y-3">
                <div className="flex items-center justify-between">
                  <dt className="text-sm text-slate-500">Plan</dt>
                  <dd className="text-sm font-semibold text-slate-900">
                    {submittedRequest.plan.name}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-sm text-slate-500">Price</dt>
                  <dd className="text-sm font-semibold text-slate-900">
                    {formatInr(submittedRequest.plan.priceInr)}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-sm text-slate-500">Status</dt>
                  <dd className="text-sm font-semibold text-amber-700">
                    Pending approval
                  </dd>
                </div>
                {submittedRequest.paymentReference && (
                  <div className="flex items-center justify-between">
                    <dt className="text-sm text-slate-500">Payment reference</dt>
                    <dd className="text-sm text-slate-700">
                      {submittedRequest.paymentReference}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            <p className="mt-4 text-sm text-slate-500">
              No online payment was processed by TableTap. Your payment (cash
              or bank transfer) will be verified manually by the operator,
              and your plan will be activated once approved.
            </p>

            <div className="mt-6 flex items-center justify-between border-t border-orange-50 pt-4">
              <Link
                to="/restaurant/billing"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-orange-600"
              >
                <ArrowLeft className="h-4 w-4" />
                Go to Billing
              </Link>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-orange-600 transition hover:text-orange-700"
              >
                Back to home
              </Link>
            </div>
          </section>
        ) : (
          /* ── Plan selection + request form ── */
          <section
            aria-label="Checkout"
            className="rounded-2xl border border-orange-100 bg-white p-6 shadow-sm sm:p-8"
          >
            <div className="mb-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-orange-500">
                Choose a plan
              </p>
              <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Upgrade your subscription
              </h1>
              <p className="mt-2 text-sm text-slate-500">
                Payments are received externally (cash / bank transfer) and
                verified manually by the platform operator. No online payment
                is processed here.
              </p>
            </div>

            {/* Plan grid */}
            <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {plans.map((plan) => {
                const isSelected = plan.id === selectedPlanId;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => handleSelect(plan)}
                    aria-pressed={isSelected}
                    disabled={requesting}
                    className={`flex flex-col items-center rounded-xl border p-4 text-center transition ${
                      isSelected
                        ? "border-orange-500 bg-orange-50"
                        : "border-orange-100 hover:border-orange-200"
                    }`}
                  >
                    <span className="mb-2 text-xs font-extrabold uppercase tracking-widest text-orange-500">
                      {plan.name}
                    </span>
                    <div className="mb-1 flex items-baseline gap-1">
                      <span className="text-2xl font-extrabold text-slate-900">
                        {formatInr(plan.priceInr)}
                      </span>
                      <span className="text-xs font-medium text-slate-500">
                        {planPeriod(plan)}
                      </span>
                    </div>
                    {plan.tagline && (
                      <p className="mb-3 text-xs text-slate-500 leading-relaxed">
                        {plan.tagline}
                      </p>
                    )}
                    <ul className="mb-auto flex-1 space-y-1 text-xs text-slate-600">
                      {planFeatures(plan).map((feature) => (
                        <li key={feature} className="flex items-center gap-1.5">
                          <span className="h-1.5 w-1.5 rounded-full bg-orange-500 shrink-0" />
                          {feature}
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })}
            </div>

            {requestError && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              >
                <span>{requestError}</span>
              </div>
            )}

            {/* Payment reference (external payment evidence) */}
            <div className="mb-6 space-y-2">
              <label
                htmlFor="payment-reference"
                className="block text-sm font-semibold text-slate-700"
              >
                Payment reference (optional)
              </label>
              <p className="text-xs text-slate-500">
                Enter the reference for your external payment (e.g. UPI
                transaction ID or a cash-payment note). The operator verifies
                it manually before activating your plan.
              </p>
              <input
                id="payment-reference"
                name="paymentReference"
                type="text"
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g. UPI1234567890 or Cash - counter 2"
                className="mt-1.5 w-full rounded-xl border border-orange-100 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100 disabled:opacity-50 disabled:cursor-not-allowed"
                disabled={requesting || !selectedPlan}
              />
            </div>

            {/* Request activation */}
            <button
              type="button"
              onClick={handleRequestPlan}
              disabled={
                requesting ||
                !selectedPlan ||
                (isPaid && paymentReference.trim() === "")
              }
              className={`mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition ${
                requesting || !selectedPlan || (isPaid && paymentReference.trim() === "")
                  ? "bg-orange-200 text-slate-500 disabled:cursor-not-allowed disabled:shadow-none"
                  : "bg-orange-500 text-white shadow-lg shadow-orange-200 hover:bg-orange-600"
              }`}
            >
              {requesting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              {requesting
                ? "Submitting request…"
                : isPaid
                  ? `Request ${selectedPlan!.name} activation`
                  : `Activate ${selectedPlan!.name}`}
            </button>

            <p className="mt-3 text-xs text-slate-400">
              {isPaid
                ? "A paid plan is not activated until the super admin approves your request."
                : "Your request will be reviewed by the platform operator."}
            </p>

            <div className="mt-6 flex items-center justify-between border-t border-orange-50 pt-4">
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-orange-600"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to home
              </Link>
              <Link
                to="/signup"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-orange-600 transition hover:text-orange-700"
              >
                Change plan
              </Link>
            </div>
          </section>
        )}
      </main>
    </div>
  );
};

export default CheckoutPage;
