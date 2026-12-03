import { Bell, ChevronDown, Menu, ShieldCheck } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import type { AuthUser } from "../../services/authApi";

// ── Role label mapping ──────────────────────────────────────────────────

const ROLE_LABELS: Record<string, string> = {
  OWNER: "Restaurant Owner",
  STAFF: "Staff",
  RESTAURANT_OWNER: "Restaurant Owner",
  ADMIN: "Admin",
};

const roleLabel = (role: string): string =>
  ROLE_LABELS[role] ?? role.replace(/_/g, " ");

/**
 * Resolve the configured super-admin email from the VITE_ADMIN_EMAIL
 * build-time env var. When the user's email matches, an "Admin" pill is
 * rendered in the header linking to /admin/dashboard.
 *
 * The backend is the source of truth (the /api/admin/* routes require the
 * caller's email to equal ADMIN_EMAIL); this pill is purely a UX
 * affordance so the operator can find the panel. A user whose email is
 * not the configured admin still sees the pill but gets a 403 from the
 * API when they open the panel (the UI handles that gracefully).
 */
function isAdminEmail(email: string | null): boolean {
  const adminEmail = import.meta.env.VITE_ADMIN_EMAIL as string | undefined;
  if (!adminEmail) return false;
  if (!email) return false;
  return email.trim().toLowerCase() === adminEmail.trim().toLowerCase();
}

// ── Props ───────────────────────────────────────────────────────────────

type HeaderProps = {
  isSidebarOpen: boolean;
  onMenuClick: () => void;
  user: AuthUser | null;
  isLoading: boolean;
};

// ── Loading skeleton ────────────────────────────────────────────────────

const UserSkeleton = () => (
  <div
    className="flex animate-pulse items-center gap-2 rounded-full border border-orange-100 py-1 pl-1 pr-2 sm:pr-3"
    aria-label="Loading user"
  >
    <span className="grid h-9 w-9 place-items-center rounded-full bg-orange-100">
      <span className="h-4 w-4 rounded-full bg-orange-200" />
    </span>
    <div className="hidden sm:block">
      <span className="block h-3 w-16 rounded bg-slate-200" />
      <span className="mt-1.5 block h-2.5 w-24 rounded bg-slate-100" />
    </div>
  </div>
);

// ── Component ───────────────────────────────────────────────────────────

const Header = ({ isSidebarOpen, onMenuClick, user, isLoading }: HeaderProps) => {
  const navigate = useNavigate();
  return (
  <header className="sticky top-0 z-30 flex h-20 items-center justify-between border-b border-orange-100 bg-white/90 px-4 backdrop-blur sm:px-6">
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={onMenuClick}
        className="rounded-xl border border-orange-200 p-2 text-slate-700 transition hover:bg-orange-50 md:hidden"
        aria-label="Open navigation menu"
        aria-controls="restaurant-sidebar"
        aria-expanded={isSidebarOpen}
      >
        <Menu className="h-5 w-5" />
      </button>

      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-orange-500">
          Restaurant Panel
        </p>
        <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">
          {user?.restaurantName ?? "Loading…"}
        </h1>
      </div>
    </div>

    <div className="flex items-center gap-2 sm:gap-4">
      <button
        type="button"
        className="relative grid h-10 w-10 place-items-center rounded-full border border-orange-100 text-slate-600 transition hover:bg-orange-50 hover:text-orange-600"
        aria-label="Notifications (coming soon)"
        title="Notifications — coming soon"
      >
        <Bell className="h-5 w-5" />
        <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-orange-500 ring-2 ring-white" />
      </button>

      {isLoading || !user ? (
        <UserSkeleton />
      ) : (
        <>
          {/* Admin pill — only visible to the configured super admin. The
              backend enforces the same check on /api/admin/*; this is a
              pure UI affordance so the operator can find the panel. */}
          {isAdminEmail(user.email) && (
            <Link
              to="/admin/dashboard"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700 transition hover:bg-amber-100"
              aria-label="Open the super-admin panel"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Admin
            </Link>
          )}
          <button
            type="button"
            onClick={() => navigate("/restaurant/settings")}
            className="flex items-center gap-2 rounded-full border border-orange-100 py-1 pl-1 pr-2 transition hover:border-orange-200 hover:bg-orange-50 sm:pr-3"
            aria-label="Open account settings"
          >
            <span className="grid h-9 w-9 place-items-center rounded-full bg-orange-100 text-sm font-bold text-orange-700">
              {user.name.charAt(0).toUpperCase()}
            </span>
            <div className="hidden sm:block">
              <p className="text-sm font-semibold text-slate-900">{user.name}</p>
              <p className="text-xs text-slate-500">
                {roleLabel(user.role)}
              </p>
            </div>
            <ChevronDown className="hidden h-4 w-4 text-slate-400 sm:block" />
          </button>
        </>
      )}
    </div>
  </header>
  );
};

export default Header;
