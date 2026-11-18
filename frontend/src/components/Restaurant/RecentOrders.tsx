import { ClipboardList } from "lucide-react";
import DashboardPanel from "./DashboardPanel";

type OrderStatus = "Preparing" | "Ready" | "Served";

type Order = {
  id: string;
  customer: string;
  items: string;
  amount: string;
  status: OrderStatus;
};

const orders: Order[] = [
  {
    id: "#ORD-1042",
    customer: "Aarav Sharma",
    items: "2x Butter Chicken, 1x Naan",
    amount: "₹840",
    status: "Preparing",
  },
  {
    id: "#ORD-1041",
    customer: "Neha Patel",
    items: "1x Paneer Tikka, 2x Roti",
    amount: "₹560",
    status: "Ready",
  },
  {
    id: "#ORD-1040",
    customer: "Rohit Verma",
    items: "1x Chicken Biryani, 1x Raita",
    amount: "₹420",
    status: "Served",
  },
  {
    id: "#ORD-1039",
    customer: "Sanya Mehta",
    items: "3x Margherita Pizza",
    amount: "₹1,050",
    status: "Ready",
  },
  {
    id: "#ORD-1038",
    customer: "Kabir Khan",
    items: "2x Masala Dosa, 1x Chutney",
    amount: "₹390",
    status: "Served",
  },
];

const statusStyles: Record<OrderStatus, string> = {
  Preparing: "bg-amber-50 text-amber-700",
  Ready: "bg-orange-50 text-orange-700",
  Served: "bg-emerald-50 text-emerald-700",
};

const RecentOrders = () => (
  <DashboardPanel
    title="Recent Orders"
    subtitle="Latest orders at The Food Corner"
    icon={ClipboardList}
  >
    <ul className="divide-y divide-orange-50">
      {orders.map((order) => (
        <li
          key={order.id}
          className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-slate-900">{order.id}</span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  statusStyles[order.status]
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {order.status}
              </span>
            </div>

            <p className="mt-1 truncate text-sm font-medium text-slate-700">
              {order.customer}
            </p>
            <p
              className="mt-0.5 truncate text-xs text-slate-500"
              title={order.items}
            >
              {order.items}
            </p>
          </div>

          <span className="shrink-0 whitespace-nowrap text-sm font-extrabold text-slate-900 sm:text-base">
            {order.amount}
          </span>
        </li>
      ))}
    </ul>
  </DashboardPanel>
);

export default RecentOrders;
