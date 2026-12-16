import {
  ArrowRight,
  CreditCard,
  Minus,
  Plus,
  ReceiptText,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import { formatPrice } from "./menuData";
import type { CartItem } from "./types";

type CartSummaryProps = {
  items: CartItem[];
  subtotal: number;
  tax: number;
  total: number;
  onIncrease: (id: string) => void;
  onDecrease: (id: string) => void;
  onRemove?: (id: string) => void;
  onClear: () => void;
  onPlaceOrder?: () => void;
  placingOrder?: boolean;
  /** Phase 18: disable ordering while the restaurant is closed (UX hint). */
  orderDisabled?: boolean;
  tableNumber?: string;
  /** Restaurant tax rate as a fraction (0.05 = 5%); labels the tax row. */
  taxRate?: number;
};

const CartSummary = ({
  items,
  subtotal,
  tax,
  total,
  onIncrease,
  onDecrease,
  onRemove,
  onClear,
  onPlaceOrder,
  placingOrder = false,
  orderDisabled = false,
  tableNumber,
  taxRate,
}: CartSummaryProps) => {
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <section
      id="cart-summary"
      aria-labelledby="cart-heading"
      className="overflow-hidden rounded-2xl border border-orange-100 bg-white shadow-sm"
    >
      <div className="flex items-start justify-between gap-3 border-b border-orange-50 p-5">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-600">
            <ReceiptText className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <div>
            <h2
              id="cart-heading"
              className="text-lg font-extrabold text-slate-900"
            >
              Your order
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {itemCount === 0
                ? `Table ${tableNumber ?? "—"} · Dine-in`
                : `${itemCount} item${itemCount === 1 ? "" : "s"} · Table ${tableNumber ?? "—"}`}
            </p>
          </div>
        </div>

        {itemCount > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-500 transition hover:bg-orange-50 hover:text-orange-600"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        )}
      </div>

      {itemCount === 0 ? (
        <div className="flex flex-col items-center px-6 py-12 text-center">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-orange-50 text-orange-500">
            <ShoppingBag className="h-7 w-7" strokeWidth={1.6} />
          </span>
          <h3 className="mt-4 text-base font-extrabold text-slate-900">
            Your cart is empty
          </h3>
          <p className="mt-1.5 max-w-[15rem] text-sm leading-relaxed text-slate-500">
            Add something delicious from the menu to get started.
          </p>
        </div>
      ) : (
        <ul className="max-h-[22rem] divide-y divide-orange-50 overflow-y-auto px-5">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 py-4">
              <img
                src={item.image}
                alt=""
                loading="lazy"
                onError={(event) => {
                  event.currentTarget.style.display = "none";
                }}
                className="h-12 w-12 shrink-0 rounded-xl border border-orange-100 object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-slate-900">
                  {item.name}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {formatPrice(item.price)} each
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 rounded-lg border border-orange-100 bg-orange-50/60 p-1">
                <button
                  type="button"
                  onClick={() => onDecrease(item.id)}
                  aria-label={`Decrease ${item.name} quantity`}
                  className="grid h-7 w-7 place-items-center rounded-md bg-white text-orange-600 shadow-sm transition hover:bg-orange-500 hover:text-white"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span
                  aria-live="polite"
                  className="w-5 text-center text-sm font-extrabold text-slate-900"
                >
                  {item.quantity}
                </span>
                <button
                  type="button"
                  onClick={() => onIncrease(item.id)}
                  aria-label={`Increase ${item.name} quantity`}
                  className="grid h-7 w-7 place-items-center rounded-md bg-orange-500 text-white shadow-sm transition hover:bg-orange-600"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              <span className="w-16 shrink-0 text-right text-sm font-extrabold text-slate-900">
                {formatPrice(item.price * item.quantity)}
              </span>

              {onRemove && (
                <button
                  type="button"
                  onClick={() => onRemove(item.id)}
                  aria-label={`Remove ${item.name} from cart`}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2 border-t border-orange-50 p-5">
        <div className="flex items-center justify-between text-sm text-slate-500">
          <span>Subtotal</span>
          <span className="font-semibold text-slate-700">
            {formatPrice(subtotal)}
          </span>
        </div>
        <div className="flex items-center justify-between text-sm text-slate-500">
          <span>
            Taxes &amp; fees
            {taxRate != null && taxRate > 0
              ? ` (${Math.round(taxRate * 100)}%)`
              : ""}
          </span>
          <span className="font-semibold text-slate-700">
            {formatPrice(tax)}
          </span>
        </div>
        <div className="flex items-center justify-between border-t border-dashed border-orange-100 pt-3">
          <span className="text-base font-extrabold text-slate-900">Total</span>
          <span className="text-xl font-extrabold text-orange-600">
            {formatPrice(total)}
          </span>
        </div>

        <button
          type="button"
          disabled={itemCount === 0 || placingOrder || orderDisabled}
          onClick={onPlaceOrder}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-extrabold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-200 disabled:text-white/80 disabled:shadow-none"
        >
          {placingOrder ? (
            "Placing Order..."
          ) : orderDisabled ? (
            "Closed — ordering unavailable"
          ) : (
            <>
              Place Order
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
        <p className="flex items-center justify-center gap-1.5 text-xs text-slate-400">
          <CreditCard className="h-3.5 w-3.5" />
          Pay at the table · No online payment
        </p>
      </div>
    </section>
  );
};

export default CartSummary;
