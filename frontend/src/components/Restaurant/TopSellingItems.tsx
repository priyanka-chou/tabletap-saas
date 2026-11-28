import {
  CookingPot,
  Pizza,
  Salad,
  Soup,
  TrendingUp,
  UtensilsCrossed,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import DashboardPanel from "./DashboardPanel";
import type { DashboardTopItem } from "../../services/dashboardApi";

interface TopSellingItemsProps {
  items: DashboardTopItem[];
}

/** Pick a sensible icon based on the item name. */
function iconFor(name: string): LucideIcon {
  const lower = name.toLowerCase();
  if (lower.includes("pizza")) return Pizza;
  if (lower.includes("salad") || lower.includes("paneer")) return Salad;
  if (lower.includes("soup") || lower.includes("biryani")) return Soup;
  if (lower.includes("chicken") || lower.includes("curry")) return CookingPot;
  return UtensilsCrossed;
}

const TopSellingItems = ({ items }: TopSellingItemsProps) => (
  <DashboardPanel
    title="Top Selling Items"
    subtitle="Most ordered dishes (all time)"
    icon={TrendingUp}
  >
    {items.length === 0 ? (
      <p className="py-4 text-center text-sm font-medium text-slate-400">
        No sales data yet.
      </p>
    ) : (
      <ul className="space-y-3">
        {items.map(({ name, quantity }, index) => {
          const Icon = iconFor(name);
          return (
            <li
              key={name}
              className="flex items-center gap-3 rounded-xl border border-orange-50 bg-orange-50/40 p-3"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white text-orange-600 shadow-sm">
                <Icon className="h-5 w-5" strokeWidth={1.8} />
              </span>

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {name}
                </p>
                <p className="text-xs text-slate-500">{quantity} orders</p>
              </div>

              <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs font-extrabold text-orange-600 shadow-sm">
                #{index + 1}
              </span>
            </li>
          );
        })}
      </ul>
    )}
  </DashboardPanel>
);

export default TopSellingItems;
