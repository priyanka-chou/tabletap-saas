import { useState } from "react";
import { Outlet } from "react-router-dom";
import Header from "../components/Restaurant/Header";
import Sidebar from "../components/Restaurant/Sidebar";
import useAuthUser from "../hooks/useAuthUser";

/**
 * Shared layout for all /restaurant/* routes.
 *
 * Provides the existing Sidebar + Header chrome and renders the matched
 * route via <Outlet />. Each restaurant page only supplies its content,
 * so the sidebar/header code is written once.
 *
 * On mount, calls GET /api/auth/me to fetch the real authenticated user.
 * The user data is passed to the Header so it shows the actual name,
 * restaurant, and role instead of hardcoded values.
 */
const RestaurantLayout = () => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isTabletExpanded, setIsTabletExpanded] = useState(false);
  const { user, isLoading } = useAuthUser();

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
          user={user}
          isLoading={isLoading}
        />

        <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export default RestaurantLayout;
