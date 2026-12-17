import {
  useCallback,
  useEffect,
  useState,
} from "react";
import {
  Calendar,
  Clock3,
  IndianRupee,
  Loader2,
  ShoppingBag,
  Table2,
  TrendingUp,
} from "lucide-react";
import DashboardPanel from "../components/Restaurant/DashboardPanel";
import {
  getReports,
  toReportsApiError,
  type ReportsData,
  type ReportRange,
} from "../services/reportsApi";

// ── Helpers ───────────────────────────────────────────────────────────────

const formatInr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

/** Return today's date as YYYY-MM-DD (local). */
const todayIso = (): string => new Date().toISOString().slice(0, 10);

/** Return `days` days ago as YYYY-MM-DD (local). */
const daysAgoIso = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
};

// ── Page ──────────────────────────────────────────────────────────────────

const ReportsPage = () => {
  const [range, setRange] = useState<ReportRange>("Today");
  const [customFrom, setCustomFrom] = useState(daysAgoIso(0));
  const [customTo, setCustomTo] = useState(todayIso());

  const [data, setData] = useState<ReportsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");

  const fetchReports = useCallback(async () => {
    setLoading(true);
    setPageError("");
    try {
      let result: ReportsData;
      if (range === "Custom") {
        // Validate custom range before calling the API.
        if (customFrom > customTo) {
          setPageError("Start date must be on or before end date.");
          return;
        }
        result = await getReports("Custom", customFrom, customTo);
      } else {
        result = await getReports(range);
      }
      setData(result);
    } catch (err) {
      setPageError(toReportsApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [range, customFrom, customTo]);

  useEffect(() => {
    let active = true;
    void (async () => {
      // Yield once so the effect body performs no synchronous state write
      // (fetchReports may set an error before its first await).
      await Promise.resolve();
      if (active) await fetchReports();
    })();
    return () => {
      active = false;
    };
  }, [fetchReports]);

  const dateOptions: ReportRange[] = [
    "Today",
    "7 Days",
    "30 Days",
    "Custom",
  ];

  const summarySafe = data ? data.summary : null;

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
            Reports
          </h1>
          <p className="mt-1 text-base text-slate-600">
            Business performance overview
          </p>
        </div>

        {/* Date filter */}
        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="h-5 w-5 text-slate-400" />
          {dateOptions.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setRange(option)}
              className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
                range === option
                  ? "bg-orange-500 text-white shadow-sm"
                  : "border border-orange-100 bg-white text-slate-600 hover:bg-orange-50"
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {/* Custom date inputs */}
      {range === "Custom" && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-orange-100 bg-orange-50/40 px-4 py-3">
          <label className="text-sm font-semibold text-slate-700">
            From
          </label>
          <input
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
          />
          <label className="text-sm font-semibold text-slate-700">
            To
          </label>
          <input
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
          />
          <button
            type="button"
            onClick={fetchReports}
            className="rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-orange-600"
          >
            Apply
          </button>
        </div>
      )}

      {pageError && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={fetchReports}
            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="mt-6 flex items-center justify-center rounded-2xl border border-orange-100 bg-white p-12 shadow-sm">
          <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
          <span className="ml-2.5 text-sm font-semibold text-slate-500">
            Loading reports...
          </span>
        </div>
      ) : data && summarySafe ? (
        <>
          {/* Summary cards */}
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <article className="rounded-2xl border border-orange-100 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-500">
                    Revenue
                  </p>
                  <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900">
                    {formatInr(summarySafe.revenue)}
                  </p>
                </div>
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-sky-50 text-sky-600">
                  <IndianRupee className="h-5 w-5" />
                </span>
              </div>
            </article>

            <article className="rounded-2xl border border-orange-100 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-500">
                    Total Orders
                  </p>
                  <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900">
                    {summarySafe.orders}
                  </p>
                </div>
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-orange-50 text-orange-600">
                  <ShoppingBag className="h-5 w-5" />
                </span>
              </div>
            </article>

            <article className="rounded-2xl border border-orange-100 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-500">
                    Avg Order Value
                  </p>
                  <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900">
                    {formatInr(summarySafe.avgOrderValue)}
                  </p>
                </div>
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                  <TrendingUp className="h-5 w-5" />
                </span>
              </div>
            </article>

            <article className="rounded-2xl border border-orange-100 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-500">
                    Orders in Range
                  </p>
                  <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900">
                    {summarySafe.orders}
                  </p>
                </div>
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-amber-50 text-amber-600">
                  <Clock3 className="h-5 w-5" />
                </span>
              </div>
            </article>
          </div>

          {/* Sales trends — daily / weekly / monthly (grouped within range) */}
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <DashboardPanel
              title="Daily Sales"
              subtitle={`Per day for ${range.toLowerCase()}`}
              icon={TrendingUp}
            >
              {data.sales.daily.every((d) => d.orders === 0) ? (
                <p className="py-4 text-center text-sm font-medium text-slate-400">
                  No sales in this range.
                </p>
              ) : (
                <ul className="max-h-64 space-y-2 overflow-y-auto">
                  {data.sales.daily.map((d) => (
                    <li key={d.date} className="flex items-center justify-between text-sm">
                      <span className="font-medium text-slate-700">{d.date}</span>
                      <span className="font-extrabold text-slate-900">{formatInr(d.revenue)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </DashboardPanel>

            <DashboardPanel
              title="Weekly Sales"
              subtitle={`Per week for ${range.toLowerCase()}`}
              icon={TrendingUp}
            >
              {data.sales.weekly.length === 0 ? (
                <p className="py-4 text-center text-sm font-medium text-slate-400">
                  No weekly data in this range.
                </p>
              ) : (
                <ul className="max-h-64 space-y-2 overflow-y-auto">
                  {data.sales.weekly.map((w) => (
                    <li key={w.weekStart} className="flex items-center justify-between text-sm">
                      <span className="font-medium text-slate-700">Wk of {w.weekStart}</span>
                      <span className="font-extrabold text-slate-900">{formatInr(w.revenue)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </DashboardPanel>

            <DashboardPanel
              title="Monthly Sales"
              subtitle={`Per month for ${range.toLowerCase()}`}
              icon={TrendingUp}
            >
              {data.sales.monthly.length === 0 ? (
                <p className="py-4 text-center text-sm font-medium text-slate-400">
                  No monthly data in this range.
                </p>
              ) : (
                <ul className="max-h-64 space-y-2 overflow-y-auto">
                  {data.sales.monthly.map((m) => (
                    <li key={m.month} className="flex items-center justify-between text-sm">
                      <span className="font-medium text-slate-700">{m.month}</span>
                      <span className="font-extrabold text-slate-900">{formatInr(m.revenue)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </DashboardPanel>
          </div>

          {/* Item-wise sales (all items, not just top 5) */}
          <div className="mt-6">
            <DashboardPanel
              title="Item-wise Sales"
              subtitle={`Every item sold in ${range.toLowerCase()}`}
              icon={ShoppingBag}
            >
              {data.items.length === 0 ? (
                <p className="py-4 text-center text-sm font-medium text-slate-400">
                  No item sales in this range.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-orange-100 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">
                        <th className="py-2 pr-4">Item</th>
                        <th className="py-2 pr-4 text-right">Qty</th>
                        <th className="py-2 text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((item) => (
                        <tr key={item.name} className="border-b border-orange-50 last:border-0">
                          <td className="py-2 pr-4 font-semibold text-slate-900">{item.name}</td>
                          <td className="py-2 pr-4 text-right font-medium text-slate-700">{item.quantity}</td>
                          <td className="py-2 text-right font-extrabold text-slate-900">{formatInr(item.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </DashboardPanel>
          </div>

          {/* Two-column section */}
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Best selling items */}
            <DashboardPanel
              title="Best Selling Items"
              subtitle={`Top 5 for ${range.toLowerCase()}`}
              icon={TrendingUp}
            >
              {data.topItems.length === 0 ? (
                <p className="py-4 text-center text-sm font-medium text-slate-400">
                  No sales data in this range.
                </p>
              ) : (
                <ul className="space-y-3">
                  {data.topItems.map((item, index) => (
                    <li key={item.name}>
                      <div className="flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2.5">
                          <span className="grid h-7 w-7 place-items-center rounded-lg bg-orange-50 text-xs font-extrabold text-orange-600">
                            #{index + 1}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {item.name}
                          </span>
                        </div>
                        <span className="text-xs font-bold text-slate-500">
                          {item.quantity} orders
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-orange-50">
                        <div
                          className="h-full rounded-full bg-orange-500"
                          style={{
                            width: `${Math.round(
                              (item.quantity / (data.topItems[0]?.quantity || 1)) * 100,
                            )}%`,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </DashboardPanel>

            {/* Table usage */}
            <DashboardPanel
              title="Table Usage"
              subtitle={`Order share for ${range.toLowerCase()}`}
              icon={Table2}
            >
              {data.tableUsage.length === 0 ? (
                <p className="py-4 text-center text-sm font-medium text-slate-400">
                  No table data in this range.
                </p>
              ) : (
                <ul className="space-y-3">
                  {data.tableUsage.map(({ tableNumber, tableId, share }) => (
                    <li key={tableId ?? "no-table"} className="flex items-center gap-3">
                      <span className="w-8 shrink-0 text-sm font-bold text-slate-700">
                        {tableNumber !== null ? `T${tableNumber}` : "No table"}
                      </span>
                      <div className="h-3 flex-1 overflow-hidden rounded-full bg-orange-50">
                        <div
                          className={`h-full rounded-full ${
                            share >= 80
                              ? "bg-emerald-500"
                              : share >= 50
                                ? "bg-orange-500"
                                : "bg-slate-300"
                          }`}
                          style={{ width: `${share}%` }}
                        />
                      </div>
                      <span className="w-10 shrink-0 text-right text-sm font-extrabold text-slate-900">
                        {share}%
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </DashboardPanel>
          </div>
        </>
      ) : null}
    </>
  );
};

export default ReportsPage;
