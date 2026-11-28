import { ClipboardList } from "lucide-react";
import DashboardPanel from "./DashboardPanel";
import type { DashboardRecentOrder } from "../../services/dashboardApi";

type OrderStatus = "Preparing" | "Ready" | "Served";

const statusStyles: Record<OrderStatus, string> = {
  Preparing: "bg-amber-50 text-amber-700",
  Ready: "bg-orange-50 text-orange-700",
  Served: "bg-emerald-50 text-emerald-700",
};

interface RecentOrdersProps {
  orders: DashboardRecentOrder[];
}

/** Map the backend's wider status set to the UI's 3-state badge. */
function toUiStatus(status: string): OrderStatus {
  switch (status) {
    case "New":
    case "Preparing":
      return "Preparing";
    case "Ready":
      return "Ready";
    case "Served":
    case "Completed":
      return "Served";
    default:
      return "Preparing";
  }
}

const formatInr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

const formatTime = (iso: string): string => {
  try {
    return new Date(iso).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
};

const RecentOrders = ({ orders }: RecentOrdersProps) => (
  <DashboardPanel
    title="Recent Orders"
    subtitle="Latest orders at your restaurant"
    icon={ClipboardList}
  >
    {orders.length === 0 ? (
      <p className="py-4 text-center text-sm font-medium text-slate-400">
        No orders yet.
      </p>
    ) : (
      <ul className="divide-y divide-orange-50">
        {orders.map((order) => {
          const uiStatus = toUiStatus(order.status);
          return (
            <li
              key={order.id}
              className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">
                    #{order.number}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      statusStyles[uiStatus]
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {uiStatus}
                  </span>
                </div>
                <p className="mt-1 truncate text-xs text-slate-500">
                  {formatTime(order.placedAt)}
                </p>
                <p
                  className="mt-0.5 truncate text-xs text-slate-500"
                  title={order.itemsSummary}
                >
                  {order.itemsSummary || "No items"}
                </p>
              </div>

              <span className="shrink-0 whitespace-nowrap text-sm font-extrabold text-slate-900 sm:text-base">
                {formatInr(order.total)}
              </span>
            </li>
          );
        })}
      </ul>
    )}
  </DashboardPanel>
);

export default RecentOrders;
