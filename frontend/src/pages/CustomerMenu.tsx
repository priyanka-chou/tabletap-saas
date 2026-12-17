import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  Radar,
  ShoppingBag,
  Sparkles,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  CartSummary,
  MenuCategory,
  MenuCategoryNav,
  RestaurantHeader,
} from "../components/Customer";
import { formatPrice } from "../components/Customer/menuData";
import type { Cart, CartItem, MenuItem, MenuCategory as MenuCategoryData } from "../components/Customer/types";
import {
  getPublicMenuByQrToken,
  createPublicOrderByQrToken,
  toPublicMenuApiError,
  type PublicCreatedOrder,
  type PublicMenuItem,
  type PublicRestaurantInfo,
} from "../services/publicMenuApi";
import {
  getLatestCustomerOrder,
  recordCustomerOrder,
  type StoredCustomerOrderTrack,
} from "../services/customerOrderTracking";
import { loadCart, saveCart } from "../services/customerCartStorage";
import { Link, useSearchParams } from "react-router-dom";

// ── Config ─────────────────────────────────────────────────────────────────

/**
 * Base origin for static uploads. Same logic as MenuPage: the backend serves
 * /uploads via express.static at the server root (NOT under /api), so the
 * uploads origin is VITE_API_URL with any trailing /api stripped.
 */
const UPLOADS_BASE = (import.meta.env.VITE_API_URL || "http://localhost:3001").replace(/\/api\/?$/, "");

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * Resolve a backend menu image to an absolute URL the browser can load.
 *
 * The backend stores uploaded dish photos as a relative path
 * (`/uploads/<file>`), so we prefix it with the server origin. Blob (live
 * preview) and absolute http(s) URLs pass through unchanged.
 *
 * An empty / missing image returns `""` so the card shows its built-in
 * placeholder instead of rendering a broken `<img src="">`.
 */
const resolveImageSrc = (url: string | null | undefined): string => {
  if (!url) return "";
  if (url.startsWith("blob:") || url.startsWith("http")) return url;
  return `${UPLOADS_BASE}${url}`;
};

// ── Helpers ───────────────────────────────────────────────────────────────

/** Group backend menu items into UI sections.
 * Phase 19: when the API provides ordered `categories`, sections follow
 * that order and items match by categoryId first (legacy name string as
 * fallback). Without categories (older mocks/responses) the previous
 * name-grouping behaviour is preserved exactly.
 */
function groupItemsByCategory(
  items: PublicMenuItem[],
  categories?: { id: string; name: string }[] | null,
): MenuCategoryData[] {
  const toSection = (name: string, categoryItems: PublicMenuItem[]) => ({
    id: name.toLowerCase().replace(/\s+/g, "-"),
    name,
    description: "",
    icon: Sparkles,
    items: categoryItems.map((i) => i as unknown as MenuItem),
  });

  if (categories && categories.length > 0) {
    const byId = new Map<string, PublicMenuItem[]>();
    const byName = new Map<string, PublicMenuItem[]>();
    for (const item of items) {
      if (item.categoryId) {
        const list = byId.get(item.categoryId) ?? [];
        list.push(item);
        byId.set(item.categoryId, list);
      } else {
        const key = (item.category || "Other").toLowerCase();
        const list = byName.get(key) ?? [];
        list.push(item);
        byName.set(key, list);
      }
    }
    const sections: MenuCategoryData[] = [];
    const consumed = new Set<string>();
    for (const cat of categories) {
      const matched = [
        ...(byId.get(cat.id) ?? []),
        ...(byName.get(cat.name.toLowerCase()) ?? []),
      ];
      consumed.add(cat.name.toLowerCase());
      if (matched.length > 0) sections.push(toSection(cat.name, matched));
    }
    const leftovers = [...byName.entries()]
      .filter(([name]) => !consumed.has(name))
      .sort(([a], [b]) => a.localeCompare(b));
    for (const [name, list] of leftovers) {
      sections.push(
        toSection(name === "other" ? "Other" : name, list),
      );
    }
    return sections;
  }

  const map = new Map<string, PublicMenuItem[]>();
  for (const item of items) {
    const cat = item.category || "Other";
    const list = map.get(cat) ?? [];
    list.push(item);
    map.set(cat, list);
  }
  return Array.from(map.entries()).map(([name, categoryItems]) =>
    toSection(name, categoryItems),
  );
}

// ── Idempotency helper ───────────────────────────────────────────────────
// Mint a 32-hex-char token (128 bits) from the browser's CSPRNG. The
// backend treats it as an opaque unique string; the exact character set
// doesn't matter, the DB enforces uniqueness. We use 16 random bytes →
// 32 hex chars to keep the wire payload compact and unambiguous.
function randomOrderKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Page ──────────────────────────────────────────────────────────────────

const CustomerMenu = () => {
  const [searchParams] = useSearchParams();
  // The QR URL is /customer/menu?slug=<slug>&table=<qrToken>. The `table`
  // param holds the table's random opaque QR token (a string — NOT the
  // numeric table id/number). The backend uses it to resolve the exact
  // restaurant + table, so it is the authoritative identifier.
  const token = searchParams.get("table") ?? "";

  const [restaurant, setRestaurant] = useState<PublicRestaurantInfo | null>(null);
  const [apiCategories, setApiCategories] = useState<
    { id: string; name: string; sortOrder: number }[] | null
  >(null);
  const [items, setItems] = useState<PublicMenuItem[]>([]);
  const [resolvedTableNumber, setResolvedTableNumber] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");

  // Cart restored per QR token on mount, so it survives Back navigation
  // from tracking and page refresh; persisted on every change below and
  // cleared only via clearCart() after a successful order (a failed
  // placement leaves state + storage untouched for retry).
  const [cart, setCart] = useState<Cart>(() => (token ? loadCart(token) : {}));
  const [cartOpen, setCartOpen] = useState(false);
  const [placingOrder, setPlacingOrder] = useState(false);
  // The most recently created order in this session. `trackingToken` is the
  // bearer capability for the login-free tracking page; on success it is also
  // persisted (per QR token) via customerOrderTracking so the customer can
  // reopen tracking after Back navigation / refresh — React state alone is
  // lost whenever this page remounts.
  const [placedOrder, setPlacedOrder] = useState<PublicCreatedOrder | null>(null);
  // Latest order previously placed from this same QR code on this device.
  const [storedOrder, setStoredOrder] = useState<StoredCustomerOrderTrack | null>(
    () => (token ? getLatestCustomerOrder(token) : null),
  );
  const orderPlaced = placedOrder !== null;
  // The order the tracking banner should point at: the just-placed order in
  // this session, otherwise the latest persisted one for this QR code.
  const activeTracking = placedOrder
    ? {
        trackingToken: placedOrder.trackingToken,
        number: placedOrder.number,
        tableNumber: placedOrder.tableNumber,
      }
    : storedOrder;
  const [orderError, setOrderError] = useState("");
  // Idempotency token, minted once per logical order (on first tap of
  // "Place Order"). Every retry / re-tap in the same session reuses it, so
  // a perceived failure (timeout, network blip) followed by a manual retry
  // never produces a duplicate order — the backend resolves to the
  // already-created row instead of inserting a second one.
  const orderKeyRef = useRef<string | null>(null);

  // The table number shown in the header/summary comes from the table the
  // backend resolved from the QR token.
  const tableNumber = resolvedTableNumber;

  const fetchMenu = useCallback(() => {
    setLoading(true);
    setPageError("");
    if (token) {
      // QR scan path: resolve the menu + table from the token.
      getPublicMenuByQrToken(token)
        .then((data) => {
          setRestaurant(data.restaurant);
          setApiCategories(data.categories ?? null);
          setItems(data.items);
          setResolvedTableNumber(data.tableNumber);
        })
        .catch((err) => setPageError(toPublicMenuApiError(err).message))
        .finally(() => setLoading(false));
    } else {
      // No token: the page can only be reached by scanning a table QR code.
      setLoading(false);
      setPageError(
        "Missing table QR code. Please scan your table's QR code to open the menu.",
      );
    }
  }, [token]);

  useEffect(() => {
    let active = true;
    if (!token) {
      // No token: the page can only be reached by scanning a table QR code.
      // Deferred so the effect body itself performs no synchronous setState.
      void Promise.resolve().then(() => {
        if (!active) return;
        setLoading(false);
        setPageError(
          "Missing table QR code. Please scan your table's QR code to open the menu.",
        );
      });
      return () => {
        active = false;
      };
    }
    (async () => {
      try {
        const data = await getPublicMenuByQrToken(token);
        if (!active) return;
        setRestaurant(data.restaurant);
        setApiCategories(data.categories ?? null);
        setItems(data.items);
        setResolvedTableNumber(data.tableNumber);
      } catch (err) {
        if (active) setPageError(toPublicMenuApiError(err).message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  // Persist cart changes against this table's QR token (cleared entry when
  // the cart empties — including the clearCart() after a successful order).
  useEffect(() => {
    if (token) saveCart(token, cart);
  }, [cart, token]);

  const increaseQuantity = (id: string) =>
    setCart((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 }));

  const decreaseQuantity = (id: string) =>
    setCart((current) => {
      const next = { ...current };
      const quantity = next[id] ?? 0;
      if (quantity <= 1) {
        delete next[id];
      } else {
        next[id] = quantity - 1;
      }
      return next;
    });

  const clearCart = () => setCart({});

  const removeFromCart = (id: string) =>
    setCart((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });

  const allItems = useMemo(
    () =>
      items.map((item) => ({
        ...item,
        image: resolveImageSrc(item.imageUrl),
        prepTime: "",
      })),
    [items],
  );

  const cartItems = useMemo<CartItem[]>(
    () =>
      allItems
        .filter((item) => (cart[item.id] ?? 0) > 0)
        .map((item) => ({ ...item, quantity: cart[item.id] })),
    [allItems, cart],
  );

  const itemCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = cartItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  // Use the restaurant's configured tax rate (same source the backend uses
  // for the actual charge). The stored value is a fraction (0.05 = 5%) and
  // is validated here exactly like the backend: malformed data falls back to
  // 0 instead of rendering NaN.
  const rawTaxRate =
    restaurant?.settings && typeof restaurant.settings === "object"
      ? (restaurant.settings as { taxRate?: unknown }).taxRate
      : undefined;
  const taxRate =
    typeof rawTaxRate === "number" &&
    Number.isFinite(rawTaxRate) &&
    rawTaxRate >= 0 &&
    rawTaxRate <= 1
      ? rawTaxRate
      : 0;
  const tax = Math.round(subtotal * taxRate);
  const total = subtotal + tax;

  // Phase 18: server-evaluated open state (UX hint only — the public
  // order endpoint re-checks authoritatively and returns
  // RESTAURANT_CLOSED if the restaurant closes mid-session).
  const restaurantTimezone =
    restaurant?.operatingHours?.timezone ?? "Asia/Kolkata";
  const isClosedNow = restaurant?.isOpenNow === false;
  const formatLocalInstant = (iso: string | null | undefined): string =>
    iso
      ? new Intl.DateTimeFormat("en-US", {
          timeZone: restaurantTimezone,
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(new Date(iso))
      : "";
  const closedBannerText = isClosedNow
    ? `Closed${restaurant?.nextOpeningTime ? ` — Opens ${formatLocalInstant(restaurant.nextOpeningTime)}` : ""}`
    : null;

  const handlePlaceOrder = async () => {
    if (!token || itemCount === 0) return;
    if (isClosedNow) {
      setOrderError(
        closedBannerText
          ? `This restaurant is closed right now. ${closedBannerText.replace("Closed — Opens", "It opens")}.`
          : "This restaurant is currently closed.",
      );
      return;
    }
    setPlacingOrder(true);
    setOrderError("");
    try {
      // Mint the idempotency key exactly once per logical order. Subsequent
      // taps in the same session reuse it; a successful placement resets
      // it so the next (new) order gets a fresh key.
      if (!orderKeyRef.current) {
        orderKeyRef.current = randomOrderKey();
      }
      const created = await createPublicOrderByQrToken(token, {
        items: cartItems.map((item) => ({
          menuItemId: item.id,
          quantity: item.quantity,
        })),
        orderKey: orderKeyRef.current,
      });
      setPlacedOrder(created);
      // Persist the tracking link against this table's QR token so it
      // survives Back navigation and refresh (separate orders coexist;
      // a retry that rotated the token replaces the same number's record).
      const stored = recordCustomerOrder(token, {
        trackingToken: created.trackingToken,
        number: created.number,
        tableNumber: created.tableNumber,
        placedAt: Date.now(),
      });
      if (stored) setStoredOrder(stored);
      clearCart();
      orderKeyRef.current = null;
    } catch (err) {
      setOrderError(toPublicMenuApiError(err).message);
      // Keep orderKeyRef on error so a retry reuses the same key — a
      // perceived failure (408/500/timeout) followed by a manual tap must
      // NOT create a second order.
    } finally {
      setPlacingOrder(false);
    }
  };

  const menuCategories = useMemo(
  () => groupItemsByCategory(allItems, apiCategories),
  [allItems, apiCategories],
);

  return (
    <div className="min-h-screen bg-[#fffaf5] text-slate-900">
      <RestaurantHeader
        restaurantName={restaurant?.name}
        tableNumber={tableNumber != null ? String(tableNumber) : undefined}
        address={restaurant?.address ?? undefined}
        logoUrl={restaurant?.logoUrl ?? undefined}
        description={restaurant?.description ?? null}
        isOpenNow={restaurant?.isOpenNow ?? true}
      />

      <main className="mx-auto max-w-7xl px-4 pb-32 pt-6 sm:px-6 sm:pt-8 lg:px-8 lg:pb-12">
        {!loading && restaurant && (
          <div
            role="status"
            className={`mb-5 rounded-2xl border px-4 py-3 text-sm font-semibold ${
              isClosedNow
                ? "border-red-200 bg-red-50 text-red-700"
                : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {isClosedNow ? (
              <span>{closedBannerText}</span>
            ) : restaurant.operatingHours === null ? (
              <span>Open now</span>
            ) : restaurant.todayHours &&
              restaurant.todayHours.open !== null &&
              restaurant.todayHours.open === restaurant.todayHours.close ? (
              <span>Open 24 hours today</span>
            ) : (
              <span>
                Open now
                {restaurant.closesAt
                  ? ` · Closes ${formatLocalInstant(restaurant.closesAt)}`
                  : ""}
                {restaurant.todayHours?.open && restaurant.todayHours?.close
                  ? ` · Today ${restaurant.todayHours.open}–${restaurant.todayHours.close}`
                  : ""}
              </span>
            )}
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Loader2 className="h-8 w-8 animate-spin text-orange-500" />
            <p className="mt-3 text-sm font-semibold text-slate-500">
              Loading menu...
            </p>
          </div>
        ) : pageError ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-8 text-center">
            <p className="text-sm font-semibold text-red-700">{pageError}</p>
            <button
              type="button"
              onClick={fetchMenu}
              className="mt-4 rounded-xl bg-red-600 px-5 py-2 text-sm font-bold text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <UtensilsCrossed className="h-12 w-12 text-orange-200" />
            <p className="mt-4 text-lg font-extrabold text-slate-900">
              Menu is empty
            </p>
            <p className="mt-1 text-sm text-slate-500">
              This restaurant hasn&apos;t added any dishes yet.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-500 text-white shadow-sm shadow-orange-200">
                <Sparkles className="h-5 w-5" strokeWidth={1.8} />
              </span>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-orange-500">
                  Dine-in ordering
                </p>
                <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                  Explore the menu
                </h2>
                <p className="mt-1.5 text-sm text-slate-500 sm:text-base">
                  Scan, order and relax — we&apos;ll bring it right to your
                  table.
                </p>
              </div>
            </div>

            {activeTracking && (
              <div className="mt-6 overflow-hidden rounded-2xl border border-emerald-200 bg-emerald-50">
                <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-500 text-white shadow-sm shadow-emerald-200">
                      <CheckCircle2 className="h-5 w-5" strokeWidth={1.9} />
                    </span>
                    <div>
                      <p className="text-sm font-extrabold text-emerald-800">
                        {placedOrder ? "Order placed!" : "Your order"}
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-emerald-700">
                        Order #{activeTracking.number}
                        {activeTracking.tableNumber != null &&
                          ` · Table ${activeTracking.tableNumber}`}
                      </p>
                      <p className="mt-0.5 text-xs text-emerald-700/80">
                        We&apos;ll bring it right to your table. Follow every
                        status update live.
                      </p>
                    </div>
                  </div>
                  <Link
                    to={`/customer/order/${encodeURIComponent(activeTracking.trackingToken)}`}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm shadow-emerald-200 transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-300"
                  >
                    <Radar className="h-4 w-4" />
                    Track Your Order
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            )}

            {orderError && (
              <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-4 text-center">
                <p className="text-sm font-bold text-red-700">{orderError}</p>
              </div>
            )}

            <MenuCategoryNav categories={menuCategories} />

            <div className="mt-7 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
              <div className="space-y-10">
                {menuCategories.map((category) => (
                  <MenuCategory
                    key={category.id}
                    category={category}
                    cart={cart}
                    onIncrease={increaseQuantity}
                    onDecrease={decreaseQuantity}
                  />
                ))}
              </div>

              <aside className="hidden lg:block lg:sticky lg:top-6" aria-label="Order summary">
                <CartSummary
                  items={cartItems}
                  subtotal={subtotal}
                  tax={tax}
                  total={total}
                  onIncrease={increaseQuantity}
                  onDecrease={decreaseQuantity}
                  onRemove={removeFromCart}
                  onClear={clearCart}
                  onPlaceOrder={handlePlaceOrder}
                  placingOrder={placingOrder}
                  orderDisabled={isClosedNow}
                  tableNumber={tableNumber != null ? String(tableNumber) : undefined}
                  taxRate={taxRate}
                />
              </aside>
            </div>
          </>
        )}
      </main>

      {/* Mobile cart review drawer: the sticky summary aside is desktop-only,
          so small screens review/edit the same cart here before ordering. */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center lg:hidden">
          <button
            type="button"
            aria-label="Close cart"
            onClick={() => setCartOpen(false)}
            className="absolute inset-0 bg-slate-900/40"
          />
          <div className="relative max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-[#fffaf5] p-4 shadow-xl sm:rounded-3xl">
            <button
              type="button"
              aria-label="Close cart"
              onClick={() => setCartOpen(false)}
              className="absolute right-4 top-4 z-10 grid h-8 w-8 place-items-center rounded-full bg-white text-slate-500 shadow-sm transition hover:text-orange-600"
            >
              <X className="h-4 w-4" />
            </button>
            <CartSummary
              items={cartItems}
              subtotal={subtotal}
              tax={tax}
              total={total}
              onIncrease={increaseQuantity}
              onDecrease={decreaseQuantity}
              onRemove={removeFromCart}
              onClear={clearCart}
              onPlaceOrder={() => {
                setCartOpen(false);
                void handlePlaceOrder();
              }}
              placingOrder={placingOrder}
              orderDisabled={isClosedNow}
              tableNumber={tableNumber != null ? String(tableNumber) : undefined}
              taxRate={taxRate}
            />
          </div>
        </div>
      )}

      {itemCount > 0 && !orderPlaced && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-orange-100 bg-white/95 px-4 py-3 shadow-[0_-8px_24px_rgba(249,115,22,0.08)] backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
            <div className="min-w-0 items-center justify-center gap-3 flex">
              <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-600">
                <ShoppingBag className="h-5 w-5" />
                <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-orange-500 text-[10px] font-extrabold text-white">
                  {itemCount}
                </span>
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs text-slate-500">
                  {itemCount} item{itemCount === 1 ? "" : "s"} in your order
                </p>
                <p className="text-lg font-extrabold text-slate-900">
                  {formatPrice(total)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="inline-flex shrink-0 items-center justify-center rounded-xl border border-orange-200 bg-white px-4 py-3 text-sm font-extrabold text-orange-600 shadow-sm transition hover:bg-orange-50"
            >
              View cart
            </button>
            <button
              type="button"
              onClick={handlePlaceOrder}
              disabled={placingOrder || isClosedNow}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-orange-500 px-5 py-3 text-sm font-extrabold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 disabled:opacity-50"
            >
              {placingOrder ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  Place Order
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomerMenu;
