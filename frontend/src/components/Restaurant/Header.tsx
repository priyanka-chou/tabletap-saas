// 
import { useEffect, useRef, useState } from "react";
import {
  Bell,
  CheckCheck,
  ChevronDown,
  Menu,
  ShieldCheck,
  X,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import type { AuthUser } from "../../services/authApi";
import { getSocket } from "../../services/socket";
import { getRestaurant } from "../../services/restaurantApi";
import RestaurantLogo from "./RestaurantLogo";
import {
  getNotifications,
  getUnreadNotificationCount,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  type AppNotification,
} from "../../services/notificationsApi";

// ── Role label mapping ──────────────────────────────────────────────────

const ROLE_LABELS: Record<string, string> = {
  OWNER: "Restaurant Owner",
  STAFF: "Staff",
  RESTAURANT_OWNER: "Restaurant Owner",
  ADMIN: "Admin",
};

const roleLabel = (role: string): string =>
  ROLE_LABELS[role] ?? role.replace(/_/g, " ");

function isAdminEmail(email: string | null): boolean {
  const adminEmail = import.meta.env.VITE_ADMIN_EMAIL as string | undefined;
  if (!adminEmail || !email) return false;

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

// ── Notification date ───────────────────────────────────────────────────

function formatNotificationDate(date: string): string {
  return new Date(date).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

// ── Component ───────────────────────────────────────────────────────────

const Header = ({
  isSidebarOpen,
  onMenuClick,
  user,
  isLoading,
}: HeaderProps) => {
  const navigate = useNavigate();

  // Phase 20: restaurant branding (logo) for the dashboard header.
  const [restaurant, setRestaurant] = useState<{
    name: string;
    logoUrl: string | null;
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    let isActive = true;
    getRestaurant()
      .then((r) => {
        if (isActive) setRestaurant({ name: r.name, logoUrl: r.logoUrl });
      })
      .catch(() => {
        // Branding is optional for the header; ignore fetch failures.
      });
    return () => {
      isActive = false;
    };
  }, [user]);

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const [notificationsError, setNotificationsError] = useState(false);
  // Synchronous mirror of `notifications` for dedupe checks inside the
  // socket handler (state updaters may run after the next event arrives).
  const notificationsRef = useRef<AppNotification[]>([]);

  useEffect(() => {
    notificationsRef.current = notifications;
  }, [notifications]);

  // Load notifications when the restaurant user is available.
  useEffect(() => {
    if (isLoading || !user) return;

    let isActive = true;

    async function loadNotifications() {
      setIsLoadingNotifications(true);
      setNotificationsError(false);

      try {
        const [list, count] = await Promise.all([
          getNotifications(1, 20),
          getUnreadNotificationCount(),
        ]);

        if (!isActive) return;

        setNotifications(list.notifications);
        // Reconcile with the server-provided unread count so the badge never
        // drifts from the database (the local +1 on live events can accumulate
        // stale deltas, e.g. for a notification that arrived off-page).
        setUnreadCount(count);
      } catch (error) {
        if (!isActive) return;
        console.error("Failed to load notifications:", error);
        setNotificationsError(true);
      } finally {
        if (isActive) {
          setIsLoadingNotifications(false);
        }
      }
    }

    void loadNotifications();

    return () => {
      isActive = false;
    };
  }, [user, isLoading]);

  // Listen for new notifications through the existing shared socket.
  useEffect(() => {
    if (isLoading || !user) return;

    const socket = getSocket();

    const handleNewNotification = (notification: AppNotification) => {
      // Dedupe on the ref mirror (not the state updater) so the unread
      // badge increments only when the notification is actually inserted —
      // a duplicate delivery must move neither the list nor the badge.
      if (notificationsRef.current.some((item) => item.id === notification.id)) {
        return;
      }
      const next = [notification, ...notificationsRef.current].slice(0, 20);
      notificationsRef.current = next;
      setNotifications(next);

      if (!notification.isRead) {
        setUnreadCount((previous) => previous + 1);
      }
    };

    socket.on("notification:new", handleNewNotification);

    return () => {
      socket.off("notification:new", handleNewNotification);
    };
  }, [user, isLoading]);

  // Mark one notification as read.
  const handleMarkAsRead = async (notification: AppNotification) => {
    if (notification.isRead) return;

    try {
      await markNotificationAsRead(notification.id);

      setNotifications((previous) =>
        previous.map((item) =>
          item.id === notification.id ? { ...item, isRead: true } : item,
        ),
      );

      setUnreadCount((previous) => Math.max(0, previous - 1));
    } catch (error) {
      console.error("Failed to mark notification as read:", error);
    }
  };

  // Mark every notification as read.
  const handleMarkAllAsRead = async () => {
    if (unreadCount === 0 || isMarkingAll) return;

    setIsMarkingAll(true);

    try {
      await markAllNotificationsAsRead();

      setNotifications((previous) =>
        previous.map((item) => ({ ...item, isRead: true })),
      );

      setUnreadCount(0);
    } catch (error) {
      console.error("Failed to mark all notifications as read:", error);
    } finally {
      setIsMarkingAll(false);
    }
  };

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

        {/* Phase 20: shared restaurant logo (initials fallback). */}
        {restaurant ? (
          <RestaurantLogo
            size="sm"
            name={restaurant.name}
            logoUrl={restaurant.logoUrl}
          />
        ) : null}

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
        {/* Notification bell and dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setIsNotificationOpen((previous) => !previous)}
            className="relative grid h-10 w-10 place-items-center rounded-full border border-orange-100 text-slate-600 transition hover:bg-orange-50 hover:text-orange-600"
            aria-label={`Notifications, ${unreadCount} unread`}
            aria-expanded={isNotificationOpen}
            title="Notifications"
          >
            <Bell className="h-5 w-5" />

            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-orange-500 px-1 text-[10px] font-bold text-white ring-2 ring-white">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>

          {isNotificationOpen && (
            <div className="absolute right-0 top-14 z-50 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-orange-100 bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <div>
                  <h2 className="font-bold text-slate-900">Notifications</h2>
                  <p className="text-xs text-slate-500">
                    {unreadCount} unread
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllAsRead}
                      disabled={isMarkingAll}
                      className="flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700 disabled:opacity-50"
                    >
                      <CheckCheck className="h-4 w-4" />
                      {isMarkingAll ? "Updating..." : "Read all"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setIsNotificationOpen(false)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    aria-label="Close notifications"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="max-h-[360px] overflow-y-auto">
                {isLoadingNotifications ? (
                  <p className="px-4 py-8 text-center text-sm text-slate-500">
                    Loading notifications...
                  </p>
                ) : notificationsError ? (
                  <div className="px-4 py-8 text-center">
                    <p className="text-sm font-semibold text-slate-700">
                      Couldn&apos;t load notifications
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Please check your connection and try again.
                    </p>
                  </div>
                ) : notifications.length === 0 ? (
                  <div className="px-4 py-10 text-center">
                    <Bell className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                    <p className="text-sm font-semibold text-slate-700">
                      No notifications yet
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      New order updates will appear here.
                    </p>
                  </div>
                ) : (
                  notifications.map((notification) => (
                    <button
                      key={notification.id}
                      type="button"
                      onClick={() => handleMarkAsRead(notification)}
                      className={`block w-full border-b border-slate-100 px-4 py-3 text-left transition hover:bg-orange-50 ${
                        notification.isRead ? "bg-white" : "bg-orange-50/60"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
                            notification.isRead
                              ? "bg-slate-300"
                              : "bg-orange-500"
                          }`}
                        />

                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                            {notification.title}
                            {notification.tableNumber != null && (
                              <span className="inline-flex items-center rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-orange-700">
                                Table {notification.tableNumber}
                              </span>
                            )}
                          </span>
                          <span className="mt-1 block text-sm text-slate-600">
                            {notification.message}
                          </span>
                          <span className="mt-1.5 block text-xs text-slate-400">
                            {formatNotificationDate(notification.createdAt)}
                          </span>
                        </span>
                      </div>
                    </button>
                  ))
                )}
              </div>

              <div className="border-t border-slate-100 px-4 py-2">
                <p className="text-center text-xs text-slate-400">
                  Showing latest 20 notifications
                </p>
              </div>
            </div>
          )}
        </div>

        {isLoading || !user ? (
          <UserSkeleton />
        ) : (
          <>
            {isAdminEmail(user.email) && (
              <Link
                to="/admin/dashboard"
                className="hidden items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700 transition hover:bg-amber-100 sm:inline-flex"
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
                <p className="text-sm font-semibold text-slate-900">
                  {user.name}
                </p>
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
