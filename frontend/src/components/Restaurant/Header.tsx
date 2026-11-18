import { Bell, ChevronDown, Menu } from "lucide-react";

type HeaderProps = {
  isSidebarOpen: boolean;
  onMenuClick: () => void;
};

const Header = ({ isSidebarOpen, onMenuClick }: HeaderProps) => (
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
          The Food Corner
        </h1>
      </div>
    </div>

    <div className="flex items-center gap-2 sm:gap-4">
      <button
        type="button"
        className="relative grid h-10 w-10 place-items-center rounded-full border border-orange-100 text-slate-600 transition hover:bg-orange-50 hover:text-orange-600"
        aria-label="Notifications"
      >
        <Bell className="h-5 w-5" />
        <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-orange-500 ring-2 ring-white" />
      </button>

      <div className="flex items-center gap-2 rounded-full border border-orange-100 py-1 pl-1 pr-2 sm:pr-3">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-orange-100 text-sm font-bold text-orange-700">
          P
        </span>
        <div className="hidden sm:block">
          <p className="text-sm font-semibold text-slate-900">Priyanka</p>
          <p className="text-xs text-slate-500">Restaurant Owner</p>
        </div>
        <ChevronDown className="hidden h-4 w-4 text-slate-400 sm:block" />
      </div>
    </div>
  </header>
);

export default Header;
