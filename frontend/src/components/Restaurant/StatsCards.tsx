import {
  CheckCircle2,
  Clock3,
  IndianRupee,
  ShoppingBag,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { DashboardToday } from "../../services/dashboardApi";

type Stat = {
  label: string;
  value: string;
  icon: LucideIcon;
  iconClass: string;
};

interface StatsCardsProps {
  /**
   * The "today" block from the dashboard API, fetched by the parent. The
   * stats render straight from this authoritative backend value — there is no
   * local copy and no second fetch, so the numbers always match the rest of
   * the dashboard.
   */
  today: DashboardToday | null;
}

const formatInr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

const StatsCards = ({ today }: StatsCardsProps) => {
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

export default StatsCards;
