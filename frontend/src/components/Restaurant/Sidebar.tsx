import {
  BarChart3,
  CookingPot,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  ReceiptText,
  Settings,
  ShoppingBag,
  Table2,
  Users,
  UtensilsCrossed,
  User,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { logout } from "../../services/authApi";
import { getRestaurant } from "../../services/restaurantApi";
import { getPrincipalHints, roleAllows, type RoleKey } from "../../utils/roles";
import RestaurantLogo from "./RestaurantLogo";

type NavItem = {
  label: string;
  icon: LucideIcon;
  to: string;
  /** Staff roles that may see this item (Phase 17 UX; backend enforces). */
  roles?: RoleKey[];
};

// Phase 17: nav visibility mirrors the backend permission matrix.
// Owners (and principals not yet loaded) see everything.
const navItems: NavItem[] = [
  { label: "Dashboard", icon: LayoutDashboard, to: "/restaurant/dashboard" },
  { label: "Menu", icon: UtensilsCrossed, to: "/restaurant/menu" },
  { label: "Tables", icon: Table2, to: "/restaurant/tables", roles: ["OWNER", "MANAGER", "WAITER", "CASHIER"] },
  { label: "Orders", icon: ShoppingBag, to: "/restaurant/orders" },
  { label: "Kitchen", icon: CookingPot, to: "/restaurant/kitchen", roles: ["OWNER", "MANAGER", "KITCHEN"] },
  { label: "Reports", icon: BarChart3, to: "/restaurant/reports", roles: ["OWNER", "MANAGER"] },
  { label: "Billing", icon: ReceiptText, to: "/restaurant/billing", roles: ["OWNER", "MANAGER"] },
  { label: "Settings", icon: Settings, to: "/restaurant/settings", roles: ["OWNER"] },
  { label: "Staff", icon: Users, to: "/restaurant/staff", roles: ["OWNER"] },
  { label: "Profile", icon: User, to: "/restaurant/profile", roles: ["OWNER"] },
];

type SidebarContentProps = {
  compact?: boolean;
  showCollapseToggle?: boolean;
  isTabletExpanded?: boolean;
  onToggleTabletExpand?: () => void;
  onNavigate?: () => void;
  onClose?: () => void;
  pendingOrdersCount?: number;
  /** Restaurant name from the shared auth user (kept fresh on rename). */
  restaurantName?: string;
};

function SidebarContent({
  compact = false,
  showCollapseToggle = false,
  isTabletExpanded = false,
  onToggleTabletExpand,
  onNavigate,
  onClose,
  pendingOrdersCount = 0,
  restaurantName,
}: SidebarContentProps) {
  const navigate = useNavigate();
  const toggleLabel = isTabletExpanded ? "Collapse sidebar" : "Expand sidebar";

  // Phase 20: restaurant branding (logo) for the sidebar branding area.
  const [restaurant, setRestaurant] = useState<{
    name: string;
    logoUrl: string | null;
  } | null>(null);

  useEffect(() => {
    let isActive = true;
    getRestaurant()
      .then((r) => {
        if (isActive) setRestaurant({ name: r.name, logoUrl: r.logoUrl });
      })
      .catch(() => {
        // Branding is optional; ignore fetch failures.
      });
    return () => {
      isActive = false;
    };
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex w-full items-center rounded-xl py-3 text-sm font-medium transition ${
      compact ? "justify-center" : "gap-3 px-3"
    } ${
      isActive
        ? "bg-orange-50 text-orange-600 shadow-sm"
        : "text-slate-600 hover:bg-orange-50 hover:text-orange-600"
    }`;

  return (
    <div className="flex h-full flex-col bg-white">
      <div
        className={`flex h-20 items-center border-b border-orange-100 ${
          compact ? "justify-center px-3" : onClose ? "justify-between px-4" : "px-6"
        }`}
      >
        <div className="flex items-center gap-3">
          {/* Phase 20: show the restaurant logo when set; otherwise keep
              the existing TableTap brand icon. */}
          {restaurant?.logoUrl ? (
            <RestaurantLogo
              size="sm"
              name={restaurantName || restaurant?.name || "Restaurant"}
              logoUrl={restaurant?.logoUrl}
            />
          ) : (
            <span className="grid h-10 w-10 place-items-center rounded-full bg-orange-500 text-white shadow-sm">
              <QrCode className="h-5 w-5" strokeWidth={2} />
            </span>
          )}
          {!compact && (
            <span className="text-xl font-extrabold text-slate-900">
              Table<span className="text-orange-500">Tap</span>
            </span>
          )}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 transition hover:bg-orange-50 hover:text-orange-600"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {showCollapseToggle && (
        <div className={`flex px-4 pt-3 ${compact ? "justify-center" : "justify-end"}`}>
          <button
            type="button"
            onClick={onToggleTabletExpand}
            className="rounded-lg p-2 text-slate-500 transition hover:bg-orange-50 hover:text-orange-600"
            aria-label={toggleLabel}
            title={toggleLabel}
          >
            {isTabletExpanded ? (
              <PanelLeftClose className="h-5 w-5" strokeWidth={1.8} />
            ) : (
              <PanelLeftOpen className="h-5 w-5" strokeWidth={1.8} />
            )}
          </button>
        </div>
      )}

      <nav
        className={`flex-1 py-4 ${compact ? "px-2" : "px-4"}`}
        aria-label="Restaurant navigation"
      >
        {!compact && (
          <p className="px-3 pb-3 text-xs font-semibold uppercase tracking-widest text-slate-400">
            Restaurant
          </p>
        )}

        <div className="space-y-1">
          {navItems
            .filter((item) => roleAllows(getPrincipalHints(), item.roles ?? ["OWNER", "MANAGER", "WAITER", "KITCHEN", "CASHIER"]))
            .map(({ label, icon: Icon, to }) => (
            <NavLink
              key={label}
              to={to}
              className={linkClass}
              title={compact ? label : undefined}
              aria-label={compact ? label : undefined}
              onClick={onNavigate}
              end={to === "/restaurant/dashboard"}
            >
              <span className="relative inline-flex shrink-0">
  <Icon className="h-5 w-5" strokeWidth={1.8} />

  {compact &&
    pendingOrdersCount > 0 &&
    (label === "Orders" || label === "Kitchen") && (
      <span className="absolute -right-2 -top-2 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">
        {pendingOrdersCount > 99 ? "99+" : pendingOrdersCount}
      </span>
    )}
</span>

{!compact && (
  <>
    <span>{label}</span>
    <span className="ml-auto" />

    {pendingOrdersCount > 0 &&
      (label === "Orders" || label === "Kitchen") && (
        <span className="rounded-full bg-red-500 px-2 py-0.5 text-xs font-bold text-white">
          {pendingOrdersCount > 99 ? "99+" : pendingOrdersCount}
        </span>
      )}
  </>
)}
            </NavLink>
          ))}
        </div>
      </nav>

      <div className={`border-t border-orange-100 ${compact ? "p-2" : "p-4"}`}>
        <button
          type="button"
          onClick={handleLogout}
          title={compact ? "Logout" : undefined}
          aria-label={compact ? "Logout" : undefined}
          className={`flex w-full items-center rounded-xl py-3 text-sm font-medium text-slate-600 transition hover:bg-red-50 hover:text-red-600 ${
            compact ? "justify-center" : "gap-3 px-3"
          }`}
        >
          <LogOut className="h-5 w-5 shrink-0" strokeWidth={1.8} />
          {!compact && "Logout"}
        </button>
      </div>
    </div>
  );
}

type SidebarProps = {
  isOpen: boolean;
  onClose: () => void;
  isTabletExpanded: boolean;
  onToggleTabletExpand: () => void;
  pendingOrdersCount: number;
  /** Shared auth-user restaurant name so branding follows profile edits. */
  restaurantName?: string;
};

const Sidebar = ({
  isOpen,
  onClose,
  isTabletExpanded,
  onToggleTabletExpand,
  pendingOrdersCount,
  restaurantName,
}: SidebarProps) => (
  <>
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-orange-100 bg-white lg:block">
      <SidebarContent
        pendingOrdersCount={pendingOrdersCount}
        restaurantName={restaurantName}
      />
    </aside>

    <aside
      className={`fixed inset-y-0 left-0 z-40 hidden border-r border-orange-100 bg-white transition-all duration-200 md:block lg:hidden ${
        isTabletExpanded ? "w-64" : "w-20"
      }`}
    >
      <SidebarContent
  compact={!isTabletExpanded}
  showCollapseToggle
  isTabletExpanded={isTabletExpanded}
  onToggleTabletExpand={onToggleTabletExpand}
  pendingOrdersCount={pendingOrdersCount}
  restaurantName={restaurantName}
/>
    </aside>

    <div
      className={`fixed inset-0 z-50 md:hidden ${isOpen ? "" : "pointer-events-none"}`}
      aria-hidden={!isOpen}
    >
      <button
        type="button"
        aria-label="Close sidebar"
        onClick={onClose}
        className={`absolute inset-0 bg-slate-900/40 transition-opacity duration-200 ${
          isOpen ? "opacity-100" : "opacity-0"
        }`}
      />
      <aside
        id="restaurant-sidebar"
        className={`absolute inset-y-0 left-0 w-72 max-w-full bg-white shadow-xl transition-transform duration-200 ${
          isOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
       <SidebarContent
  onNavigate={onClose}
  onClose={onClose}
  pendingOrdersCount={pendingOrdersCount}
  restaurantName={restaurantName}
/>
      </aside>
    </div>
  </>
);

export default Sidebar;
