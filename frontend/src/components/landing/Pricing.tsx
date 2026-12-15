import { ArrowRight, Check } from "lucide-react";
import { useNavigate } from "react-router-dom";

type Plan = {
  name: string;
  description: string;
  price: string;
  period: string;
  cta: string;
  recommended: boolean;
  features: string[];
};

const plans: Plan[] = [
  {
    name: "FREE TRIAL",
    description: "Perfect for small restaurants",
    price: "₹0",
    period: "/ month",
    cta: "Get Started",
    recommended: false,
    features: ["Up to 5 tables", "Up to 20 menu items", "QR ordering"],
  },
  {
    name: "BASIC",
    description: "For growing businesses",
    price: "₹299",
    period: "/ month",
    cta: "Choose Plan",
    recommended: true,
    features: ["Up to 10 tables", "Up to 100 menu items", "Live order updates", "Menu management"],
  },
  {
    name: "PRO",
    description: "For large restaurants",
    price: "₹799",
    period: "/ month",
    cta: "Choose Plan",
    recommended: false,
    features: ["Unlimited tables", "Unlimited menu items", "Sales & analytics", "Priority support"],
  },
];

const Pricing = () => {
  const navigate = useNavigate();

  return (
    <section id="pricing" className="mx-auto max-w-7xl px-6 py-16">
    <div className="text-center">
      <h2 className="text-4xl font-extrabold text-slate-900">
        Simple &amp; Transparent Pricing
      </h2>
      <p className="mt-2 text-lg text-slate-600">Start free. Upgrade anytime.</p>
    </div>

    <div className="mt-12 grid gap-6 md:grid-cols-3">
      {plans.map((plan) => (
        <article
          key={plan.name}
          className={`relative flex h-full flex-col rounded-3xl border bg-white p-8 text-left shadow-sm transition hover:-translate-y-1 hover:shadow-lg ${
            plan.recommended
              ? "border-orange-500 ring-2 ring-orange-100"
              : "border-orange-100"
          }`}
        >
          {plan.recommended && (
            <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-orange-500 px-4 py-1 text-xs font-bold text-white">
              Most Popular
            </span>
          )}

          <h3 className="text-sm font-bold uppercase tracking-widest text-orange-500">
            {plan.name}
          </h3>
          <p className="mt-2 text-sm text-slate-600">{plan.description}</p>
          <p className="mt-6 text-4xl font-extrabold text-slate-900">
            {plan.price}
            <span className="ml-1 text-base font-medium text-slate-500">
              {plan.period}
            </span>
          </p>

          <div className="my-6 h-px bg-orange-100 " />
          <ul className="space-y-3">
            {plan.features.map((item) => (
              <li key={item} className="flex gap-2 text-sm text-slate-700">
                <Check className="h-5 w-5 shrink-0 text-orange-500" strokeWidth={2} />
                {item}
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={() => {
              if (plan.name === "FREE TRIAL") {
                navigate("/signup");
              } else {
                navigate(`/signup?plan=${plan.name}`);
              }
            }}
            className={`mt-auto inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 font-semibold transition  ${
              plan.recommended
                ? "bg-orange-500 text-white shadow-lg shadow-orange-200 hover:bg-orange-600"
                : "border border-orange-300 text-slate-900 hover:bg-orange-50"
            }`}
          >
            {plan.cta} <ArrowRight className="h-4 w-4" />
          </button>
        </article>
      ))}
    </div>
  </section>
  );
};

export default Pricing;
