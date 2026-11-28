import { useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { isValidPlan, type PlanName } from "../utils/planSession";

type PlanInfo = {
  name: PlanName;
  price: string;
  period: string;
  features: string[];
};

const PLAN_DETAILS: Record<PlanName, PlanInfo> = {
  BASIC: {
    name: "BASIC",
    price: "₹299",
    period: "/ month",
    features: [
      "Up to 10 tables",
      "Live order updates",
      "Menu management",
    ],
  },
  PRO: {
    name: "PRO",
    price: "₹799",
    period: "/ month",
    features: [
      "Unlimited tables",
      "Sales & analytics",
      "Priority support",
    ],
  },
};

const CheckoutPage = () => {
  const [searchParams] = useSearchParams();
  const planParam = searchParams.get("plan");
  const [isProcessing, setIsProcessing] = useState(false);

  // If the plan is missing or invalid, redirect back to signup (not a broken page).
  if (!isValidPlan(planParam)) {
    return <Navigate to="/signup" replace />;
  }

  const plan = PLAN_DETAILS[planParam];

  const handlePay = () => {
    // UI state only — no real payment is processed.
    // Future: call the payment gateway API here.
    setIsProcessing(true);
    // Simulate a brief processing state without claiming success.
    window.setTimeout(() => setIsProcessing(false), 1500);
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#fffaf5] px-4 py-10 sm:px-6">
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-orange-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-amber-200/40 blur-3xl" />

      <main className="relative w-full max-w-lg">
        <div className="mb-6 flex justify-center">
          <Link to="/" className="flex items-center gap-3" aria-label="TableTap home">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-orange-500 text-white shadow-sm">
              <CreditCard className="h-5 w-5" strokeWidth={2} />
            </span>
            <span className="text-xl font-extrabold text-slate-900">
              Table<span className="text-orange-500">Tap</span>
            </span>
          </Link>
        </div>

        <section
          aria-label="Checkout"
          className="rounded-2xl border border-orange-100 bg-white p-6 shadow-sm sm:p-8"
        >
          <div className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-widest text-orange-500">
              Checkout
            </p>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              {plan.name} Plan
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              Confirm your subscription to get started.
            </p>
          </div>

          {/* Plan summary */}
          <div className="rounded-xl border border-orange-100 bg-orange-50/50 p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700">
                {plan.name} — {plan.price}
                <span className="ml-1 text-xs font-medium text-slate-500">
                  {plan.period}
                </span>
              </span>
              <span className="rounded-full bg-orange-100 px-3 py-1 text-xs font-bold text-orange-700">
                Monthly
              </span>
            </div>
            <ul className="mt-3 space-y-2">
              {plan.features.map((feature) => (
                <li
                  key={feature}
                  className="flex items-center gap-2 text-sm text-slate-700"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-orange-500" />
                  {feature}
                </li>
              ))}
            </ul>
          </div>

          {/* Payment section (UI only — no real gateway wired up yet) */}
          <div className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="card-name"
                className="block text-sm font-semibold text-slate-700"
              >
                Card holder name
              </label>
              <input
                id="card-name"
                name="cardName"
                type="text"
                autoComplete="cc-name"
                placeholder="Full name on card"
                className="mt-1.5 w-full rounded-xl border border-orange-100 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
              />
            </div>

            <div>
              <label
                htmlFor="card-number"
                className="block text-sm font-semibold text-slate-700"
              >
                Card number
              </label>
              <input
                id="card-number"
                name="cardNumber"
                type="text"
                inputMode="numeric"
                autoComplete="cc-number"
                placeholder="1234 5678 9012 3456"
                className="mt-1.5 w-full rounded-xl border border-orange-100 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="card-expiry"
                  className="block text-sm font-semibold text-slate-700"
                >
                  Expiry
                </label>
                <input
                  id="card-expiry"
                  name="cardExpiry"
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  placeholder="MM / YY"
                  className="mt-1.5 w-full rounded-xl border border-orange-100 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                />
              </div>
              <div>
                <label
                  htmlFor="card-cvv"
                  className="block text-sm font-semibold text-slate-700"
                >
                  CVV
                </label>
                <input
                  id="card-cvv"
                  name="cardCvv"
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  placeholder="123"
                  maxLength={4}
                  className="mt-1.5 w-full rounded-xl border border-orange-100 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                />
              </div>
            </div>
          </div>

          {/* Pay button — UI state only, no fake success */}
          <button
            type="button"
            onClick={handlePay}
            disabled={isProcessing}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none"
          >
            {isProcessing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Lock className="h-4 w-4" />
            )}
            {isProcessing
              ? "Processing..."
              : `Pay ${plan.price}${plan.period}`}
          </button>

          {/* Security note */}
          <div className="mt-4 flex items-center justify-center gap-2 text-xs text-slate-400">
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
            <span>
              Payment is not yet active. Your plan will be activated after
              successful payment.
            </span>
          </div>

          {/* Back / change plan */}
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
      </main>
    </div>
  );
};

export default CheckoutPage;
