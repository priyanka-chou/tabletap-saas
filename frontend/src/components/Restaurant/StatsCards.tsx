import {
  CheckCircle2,
  Clock3,
  IndianRupee,
  ShoppingBag,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  getDashboard,
  toDashboardApiError,
  type DashboardData,
} from "../../services/dashboardApi";
import { useCallback, useEffect, useState } from "react";

type Stat = {
  label: string;
  value: string;
  icon: LucideIcon;
  iconClass: string;
};

interface StatsCardsProps {
  onRetry?: () => void;
}

const formatInr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

const StatsCards = ({ onRetry }: StatsCardsProps) => {
  // Load state
  const { data, loading, error, retry } = useDashboardData();

  if (loading) {
    return (
      <section
        aria-label="Restaurant statistics"
        className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
      >
        {[0, 1, 2, 3].map((i) => (
          <article
            key={i}
            className="animate-pulse rounded-2xl border border-orange-100 bg-white p-5 shadow-sm"
          >
            <div className="h-4 w-20 rounded bg-orange-100" />
            <div className="mt-3 h-8 w-24 rounded bg-orange-100" />
          </article>
        ))}
      </section>
    );
  }

  if (error) {
    return (
      <section
        aria-label="Restaurant statistics error"
        className="mt-8 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm font-medium text-red-700"
      >
        <div className="flex items-center justify-between">
          <span>{error}</span>
          <button
            type="button"
            onClick={onRetry ?? retry}
            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      </section>
    );
  }

  const today = data?.today;
  const stats: Stat[] = [
    {
      label: "Total Orders (Today)",
      value: String(today?.totalOrders ?? 0),
      icon: ShoppingBag,
      iconClass: "bg-orange-50 text-orange-600",
    },
    {
      label: "Pending Orders",
      value: String(today?.pendingOrders ?? 0),
      icon: Clock3,
      iconClass: "bg-amber-50 text-amber-600",
    },
    {
      label: "Completed (Today)",
      value: String(today?.completedOrders ?? 0),
      icon: CheckCircle2,
      iconClass: "bg-emerald-50 text-emerald-600",
    },
    {
      label: "Today's Sales",
      value: formatInr(today?.revenue ?? 0),
      icon: IndianRupee,
      iconClass: "bg-sky-50 text-sky-600",
    },
  ];

  return (
    <section
      aria-label="Restaurant statistics"
      className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
    >
      {stats.map(({ label, value, icon: Icon, iconClass }) => (
        <article
          key={label}
          aria-label={`${label}: ${value}`}
          className="rounded-2xl border border-orange-100 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-500">{label}</p>
              <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                {value}
              </p>
            </div>
            <span
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${iconClass}`}
            >
              <Icon className="h-5 w-5" strokeWidth={2} />
            </span>
          </div>
        </article>
      ))}
    </section>
  );
};

// ── Local hook to keep the component self-contained ─────────────────────

function useDashboardData() {
  const [state, setState] = useState<
    | { loading: true; data?: never; error?: never }
    | { loading: false; data: DashboardData; error?: never }
    | { loading: false; data?: never; error: string }
  >({ loading: true });

  const fetch = useCallback(() => {
    setState({ loading: true });
    getDashboard()
      .then((d) => setState({ loading: false, data: d }))
      .catch((err) => {
        const msg = toDashboardApiError(err).message;
        setState({ loading: false, error: msg });
      });
  }, []);

  useEffect(() => {
    fetch();
  }, [fetch]);

  if (state.loading) {
    return { data: undefined, loading: true, error: undefined, retry: fetch };
  }
  if ("error" in state && state.error) {
    return { data: undefined, loading: false, error: state.error, retry: fetch };
  }
  return { data: state.data, loading: false, error: undefined, retry: fetch };
}

export default StatsCards;
