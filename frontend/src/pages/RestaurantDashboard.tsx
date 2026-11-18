import { useState } from "react";
import Header from "../components/Restaurant/Header";
import RecentOrders from "../components/Restaurant/RecentOrders";
import Sidebar from "../components/Restaurant/Sidebar";
import StatsCards from "../components/Restaurant/StatsCards";
import TopSellingItems from "../components/Restaurant/TopSellingItems";

const RestaurantDashboard = () => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isTabletExpanded, setIsTabletExpanded] = useState(false);

  return (
    <div
      className={`min-h-screen bg-[#fffaf5] text-slate-900 ${
        isTabletExpanded ? "md:pl-64" : "md:pl-20"
      } lg:pl-64`}
    >
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        isTabletExpanded={isTabletExpanded}
        onToggleTabletExpand={() => setIsTabletExpanded((expanded) => !expanded)}
      />

      <div>
        <Header
          isSidebarOpen={isSidebarOpen}
          onMenuClick={() => setIsSidebarOpen(true)}
        />

        <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Welcome back 👋
          </h1>
          <p className="mt-3 text-base text-slate-600 sm:text-lg">
            Here&apos;s what&apos;s happening at The Food Corner today.
          </p>

          <StatsCards />

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <RecentOrders />
            <TopSellingItems />
          </div>
        </main>
      </div>
    </div>
  );
};

export default RestaurantDashboard;
