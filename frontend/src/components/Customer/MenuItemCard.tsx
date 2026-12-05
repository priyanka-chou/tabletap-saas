import {
  Clock3,
  Flame,
  Leaf,
  Minus,
  Plus,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";
import { formatPrice } from "./menuData";
import type { MenuItem } from "./types";

type MenuItemCardProps = {
  item: MenuItem;
  quantity: number;
  onIncrease: (id: string) => void;
  onDecrease: (id: string) => void;
};

const MenuItemCard = ({
  item,
  quantity,
  onIncrease,
  onDecrease,
}: MenuItemCardProps) => (
  <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-orange-100 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
    <div className="relative h-40 w-full overflow-hidden bg-linear-to-br from-orange-100 to-amber-50 sm:h-44">
      <UtensilsCrossed className="absolute inset-0 m-auto h-10 w-10 text-orange-300" />
      <img
        src={item.image}
        alt={item.name}
        loading="lazy"
        onError={(event) => {
          // A broken image (missing file, empty URL, network error) must
          // reveal the placeholder behind it instead of showing a broken-
          // image glyph.
          event.currentTarget.style.display = "none";
        }}
        className="relative h-full w-full object-cover transition duration-300 group-hover:scale-105"
      />

      {item.badge && (
        <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-extrabold text-orange-600 shadow-sm">
          {item.badge === "popular" ? (
            <Flame className="h-3.5 w-3.5" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {item.badge === "popular" ? "Popular" : "New"}
        </span>
      )}
    </div>

    <div className="flex flex-1 flex-col p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-base font-extrabold leading-snug text-slate-900">
          {item.name}
        </h3>
        <span className="shrink-0 text-base font-extrabold text-orange-600">
          {formatPrice(item.price)}
        </span>
      </div>

      <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-slate-500">
        {item.description}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <Clock3 className="h-3.5 w-3.5 text-orange-500" />
          {item.prepTime}
        </span>
        {item.isVeg && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600">
            <Leaf className="h-3.5 w-3.5" />
            Veg
          </span>
        )}
      </div>

      <div className="mt-auto pt-4">
        {quantity === 0 ? (
          <button
            type="button"
            onClick={() => onIncrease(item.id)}
            aria-label={`Add ${item.name} to cart`}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5 text-sm font-extrabold text-orange-600 transition hover:border-orange-500 hover:bg-orange-500 hover:text-white"
          >
            <Plus className="h-4 w-4" />
            Add
          </button>
        ) : (
          <div className="flex items-center justify-between rounded-xl border border-orange-200 bg-orange-50 p-1">
            <button
              type="button"
              onClick={() => onDecrease(item.id)}
              aria-label={`Decrease ${item.name} quantity`}
              className="grid h-9 w-9 place-items-center rounded-lg bg-white text-orange-600 shadow-sm transition hover:bg-orange-500 hover:text-white"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span
              aria-live="polite"
              className="text-sm font-extrabold text-slate-900"
            >
              {quantity} in cart
            </span>
            <button
              type="button"
              onClick={() => onIncrease(item.id)}
              aria-label={`Increase ${item.name} quantity`}
              className="grid h-9 w-9 place-items-center rounded-lg bg-orange-500 text-white shadow-sm transition hover:bg-orange-600"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  </article>
);

export default MenuItemCard;
