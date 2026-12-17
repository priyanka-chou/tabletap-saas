import { useCallback, useEffect, useState } from "react";
import {
  getDashboard,
  toDashboardApiError,
  type DashboardData,
} from "../services/dashboardApi";
import RecentOrders from "../components/Restaurant/RecentOrders";
import StatsCards from "../components/Restaurant/StatsCards";
import TopSellingItems from "../components/Restaurant/TopSellingItems";

const Dashboard = () => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [pageError, setPageError] = useState("");
  const [loading, setLoading] = useState(true);

  const fetchDashboard = useCallback(() => {
    setLoading(true);
    setPageError("");
    getDashboard()
      .then((d) => setData(d))
      .catch((err) => setPageError(toDashboardApiError(err).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    // Async callbacks only: no state is set synchronously in the effect
    // body (react-hooks/set-state-in-effect).
    let active = true;
    getDashboard()
      .then((d) => {
        if (active) setData(d);
      })
      .catch((err) => {
        if (active) setPageError(toDashboardApiError(err).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
        Welcome back 👋
      </h1>
      <p className="mt-3 text-base text-slate-600 sm:text-lg">
        Here&apos;s what&apos;s happening at your restaurant today.
      </p>

      {pageError ? (
        <div
          role="alert"
          className="mt-6 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={fetchDashboard}
            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      ) : loading ? null : (
        <>
          <StatsCards today={data?.today ?? null} />

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <RecentOrders orders={data?.recentOrders ?? []} />
            <TopSellingItems items={data?.topItems ?? []} />
          </div>
        </>
      )}
    </>
  );
};

export default Dashboard;
