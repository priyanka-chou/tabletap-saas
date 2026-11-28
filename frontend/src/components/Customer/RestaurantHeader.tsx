import { ChefHat, Clock3, MapPin, QrCode, Sparkles, Users } from "lucide-react";

type RestaurantHeaderProps = {
  restaurantName?: string;
  tableNumber?: string;
  address?: string;
  logoUrl?: string;
};

const RestaurantHeader = ({
  restaurantName = "Your Restaurant",
  tableNumber,
  address,
  logoUrl,
}: RestaurantHeaderProps) => (
  <header className="sticky top-0 z-30 border-b border-orange-100 bg-white/95 backdrop-blur">
    <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt={restaurantName}
              className="h-11 w-11 shrink-0 rounded-2xl object-cover shadow-sm"
            />
          ) : (
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-orange-500 text-white shadow-sm shadow-orange-200">
              <ChefHat className="h-6 w-6" strokeWidth={1.8} />
            </span>
          )}
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-500">
              Welcome to
            </p>
            <h1 className="truncate text-lg font-extrabold tracking-tight text-slate-900 sm:text-xl">
              {restaurantName}
            </h1>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {address && (
            <span className="hidden items-center gap-1.5 rounded-full border border-orange-100 bg-orange-50/70 px-3 py-2 text-xs font-semibold text-slate-700 md:inline-flex">
              <MapPin className="h-4 w-4 text-orange-500" />
              {address}
            </span>
          )}
          {tableNumber && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-500 px-3 py-2 text-xs font-bold text-white shadow-sm shadow-orange-200">
              <QrCode className="h-4 w-4" />
              Table {tableNumber}
            </span>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500 sm:text-sm">
        <span className="inline-flex items-center gap-1.5">
          <Users className="h-4 w-4 text-orange-500" />
          Dine-in
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock3 className="h-4 w-4 text-orange-500" />
          Open
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-orange-500" />
          Powered by TableTap
        </span>
      </div>
    </div>
  </header>
);

export default RestaurantHeader;
