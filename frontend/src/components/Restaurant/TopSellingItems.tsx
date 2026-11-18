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

type FoodItem = {
  name: string;
  orders: number;
  icon: LucideIcon;
};

const items: FoodItem[] = [
  { name: "Butter Chicken", orders: 142, icon: CookingPot },
  { name: "Margherita Pizza", orders: 118, icon: Pizza },
  { name: "Masala Dosa", orders: 96, icon: UtensilsCrossed },
  { name: "Paneer Tikka", orders: 84, icon: Salad },
  { name: "Chicken Biryani", orders: 73, icon: Soup },
];

const TopSellingItems = () => (
  <DashboardPanel
    title="Top Selling Items"
    subtitle="Most ordered dishes this week"
    icon={TrendingUp}
  >
    <ul className="space-y-3">
      {items.map(({ name, orders, icon: Icon }, index) => (
        <li
          key={name}
          className="flex items-center gap-3 rounded-xl border border-orange-50 bg-orange-50/40 p-3"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white text-orange-600 shadow-sm">
            <Icon className="h-5 w-5" strokeWidth={1.8} />
          </span>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900">{name}</p>
            <p className="text-xs text-slate-500">{orders} orders</p>
          </div>

          <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs font-extrabold text-orange-600 shadow-sm">
            #{index + 1}
          </span>
        </li>
      ))}
    </ul>
  </DashboardPanel>
);

export default TopSellingItems;
