import {
  CheckCircle2,
  Clock3,
  IndianRupee,
  ShoppingBag,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Stat = {
  label: string;
  value: string;
  icon: LucideIcon;
  iconClass: string;
};

const stats: Stat[] = [
  {
    label: "Total Orders",
    value: "120",
    icon: ShoppingBag,
    iconClass: "bg-orange-50 text-orange-600",
  },
  {
    label: "Pending Orders",
    value: "12",
    icon: Clock3,
    iconClass: "bg-amber-50 text-amber-600",
  },
  {
    label: "Completed Orders",
    value: "108",
    icon: CheckCircle2,
    iconClass: "bg-emerald-50 text-emerald-600",
  },
  {
    label: "Today's Sales",
    value: "₹24,500",
    icon: IndianRupee,
    iconClass: "bg-sky-50 text-sky-600",
  },
];

const StatsCards = () => (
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

export default StatsCards;
