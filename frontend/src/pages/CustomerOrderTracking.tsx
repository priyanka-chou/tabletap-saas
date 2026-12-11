import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useParams } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock3,
  Loader2,
  Package,
  QrCode,
  ReceiptText,
  RefreshCw,
  UtensilsCrossed,
  WifiOff,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import { formatPrice } from "../components/Customer/menuData";
import type { PublicOrderDetails } from "../services/publicMenuApi";
import {
  cancelPublicOrder,
  cancelPublicOrderItem,
  toOrderTrackingApiError,
  trackPublicOrder,
  type OrderTrackingStatus,
} from "../services/orderTrackingApi";
import { removeCustomerOrderByToken } from "../services/customerOrderTracking";

// ── Constants ─────────────────────────────────────────────────────────────

const POLL_INTERVAL_MS = 5000;

type ForwardStatus = Exclude<OrderTrackingStatus, "Cancelled">;

interface TimelineStep {
  status: ForwardStatus;
  label: string;
  hint: string;
  icon: LucideIcon;
}

/**
 * The forward workflow, in the exact order the backend stores it. Cancelled is
 * handled separately as a terminal state.
 */
const TIMELINE: TimelineStep[] = [
  {
    status: "New",
    label: "New",
    hint: "Order received — the kitchen has your order.",
    icon: ReceiptText,
  },
  {
    status: "Preparing",
    label: "Preparing",
    hint: "Your food is being cooked fresh.",
    icon: ChefHat,
  },
  {
    status: "Ready",
    label: "Ready",
    hint: "Ready and waiting to be served.",
    icon: Package,
  },
  {
    status: "Served",
    label: "Served",
    hint: "Enjoy your meal!",
    icon: UtensilsCrossed,
  },
  {
    status: "Completed",
    label: "Completed",
    hint: "Thanks for dining with us.",
    icon: CheckCircle2,
  },
];

const STATUS_STYLES: Record<string, string> = {
  New: "bg-sky-50 text-sky-700 ring-sky-200",
  Preparing: "bg-amber-50 text-amber-700 ring-amber-200",
  Ready: "bg-orange-50 text-orange-700 ring-orange-200",
  Served: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  Completed: "bg-slate-100 text-slate-600 ring-slate-200",
  Cancelled: "bg-red-50 text-red-700 ring-red-200",
};

// ── Helpers ───────────────────────────────────────────────────────────────

const formatDateTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Just now";
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
};

const isTerminalStatus = (status: string): boolean =>
  status === "Completed" || status === "Cancelled";

// ── Presentational pieces ─────────────────────────────────────────────────

const PageShell = ({ children }: { children: ReactNode }) => (
  <div className="min-h-screen bg-[#fffaf5] text-slate-900">
    <header className="sticky top-0 z-30 border-b border-orange-100 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-orange-500 text-white shadow-sm shadow-orange-200">
            <ChefHat className="h-6 w-6" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-500">
              TableTap
            </p>
            <h1 className="truncate text-lg font-extrabold tracking-tight text-slate-900">
              Order tracking
            </h1>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-orange-100 bg-orange-50/70 px-3 py-1.5 text-xs font-semibold text-slate-600">
          <QrCode className="h-4 w-4 text-orange-500" />
          Dine-in
        </span>
      </div>
    </header>

    <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6 sm:px-6 sm:pt-8">
      {children}
    </main>
  </div>
);

const LoadingState = () => (
  <div className="flex flex-col items-center justify-center py-24">
    <Loader2 className="h-8 w-8 animate-spin text-orange-500" />
    <p className="mt-3 text-sm font-semibold text-slate-500">
      Loading your order...
    </p>
  </div>
);

const InvalidState = () => (
  <div className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-sm">
    <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-red-50 text-red-500">
      <AlertTriangle className="h-7 w-7" />
    </span>
    <h2 className="mt-4 text-xl font-extrabold text-slate-900">
      Tracking link not valid
    </h2>
    <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-500">
      This order tracking link is invalid or has expired. It may have been
      replaced by a newer link if the order was placed again. Please ask our
      staff for help.
    </p>
  </div>
);

const ErrorState = ({
  message,
  onRetry,
  retrying,
}: {
  message: string;
  onRetry: () => void;
  retrying: boolean;
}) => (
  <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-sm">
    <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-amber-50 text-amber-500">
      <WifiOff className="h-7 w-7" />
    </span>
    <h2 className="mt-4 text-xl font-extrabold text-slate-900">
      We couldn&apos;t load your order
    </h2>
    <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-500">
      {message || "Please check your connection and try again."}
    </p>
    <button
      type="button"
      onClick={onRetry}
      disabled={retrying}
      className="mt-5 inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm shadow-orange-200 transition hover:bg-orange-600 disabled:opacity-50"
    >
      {retrying ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <RefreshCw className="h-4 w-4" />
      )}
      Try again
    </button>
  </div>
);

const StatusBadge = ({ status }: { status: string }) => {
  const style =
    STATUS_STYLES[status] ?? "bg-slate-100 text-slate-600 ring-slate-200";
  const active = !isTerminalStatus(status);
  return (
    <span
      className={`inline-flex items-center gap-2 self-start rounded-full px-3 py-1.5 text-xs font-extrabold ring-1 ${style}`}
      aria-live="polite"
    >
      {active && (
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-current" />
        </span>
      )}
      {status}
    </span>
  );
};

const StatusTimeline = ({ status }: { status: string }) => {
  const stageIndex = TIMELINE.findIndex((step) => step.status === status);

  return (
    <ol className="mt-5">
      {TIMELINE.map((step, index) => {
        const Icon = step.icon;
        const isDone = stageIndex > index;
        const isCurrent = stageIndex === index;
        const isUpcoming = stageIndex < index;

        return (
          <li key={step.status} className="relative flex gap-4 pb-7 last:pb-0">
            {index < TIMELINE.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute left-5 top-10 h-[calc(100%-2rem)] w-0.5 -translate-x-1/2 ${
                  isDone ? "bg-emerald-300" : "bg-slate-200"
                }`}
              />
            )}
            <span
              className={`relative z-10 grid h-10 w-10 shrink-0 place-items-center rounded-full border-2 ${
                isCurrent
                  ? "border-orange-400 bg-orange-50 text-orange-600"
                  : isDone
                    ? "border-emerald-300 bg-emerald-50 text-emerald-600"
                    : "border-slate-200 bg-white text-slate-300"
              }`}
            >
              <Icon className="h-5 w-5" strokeWidth={1.9} />
            </span>
            <div className={`pt-1 ${isUpcoming ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center gap-2">
                <p
                  className={`text-sm font-extrabold ${
                    isCurrent
                      ? "text-orange-700"
                      : isDone
                        ? "text-slate-900"
                        : "text-slate-500"
                  }`}
                >
                  {step.label}
                </p>
                {isCurrent && (
                  <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-orange-700">
                    Now
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">{step.hint}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
};

const SummaryRow = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-center justify-between text-sm text-slate-500">
    <span>{label}</span>
    <span className="font-semibold text-slate-700">{value}</span>
  </div>
);

// ── Page ──────────────────────────────────────────────────────────────────

const CustomerOrderTracking = () => {
  const { token } = useParams<{ token: string }>();
  const trackingToken = token ?? "";

  const [order, setOrder] = useState<PublicOrderDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  const [reconnectError, setReconnectError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [justCancelled, setJustCancelled] = useState(false);
  const [confirmItemId, setConfirmItemId] = useState<string | null>(null);
  const [cancellingItemId, setCancellingItemId] = useState<string | null>(null);
  const [itemCancelError, setItemCancelError] = useState("");
  const [itemCancelledName, setItemCancelledName] = useState<string | null>(null);
  // Kept in a ref so the polling loop can read the latest status without
  // being re-created on every render (and without stale closures).
  const orderRef = useRef<PublicOrderDetails | null>(null);

  const refresh = useCallback(async () => {
    if (!trackingToken) return;

    try {
      const data = await trackPublicOrder(trackingToken);
      orderRef.current = data;
      setOrder(data);
      setInvalid(false);
      setError("");
      setReconnectError("");
    } catch (err) {
      const info = toOrderTrackingApiError(err);
      if (info.status === 404) {
        // Unknown or rotated token: the link is gone for good. Prune just
        // this token from the device's stored tracking records (other
        // orders' links stay) so the menu stops pointing here.
        removeCustomerOrderByToken(trackingToken);
        orderRef.current = null;
        setOrder(null);
        setInvalid(true);
        setError("");
        setReconnectError("");
      } else if (orderRef.current) {
        // Transient failure: keep the last known order visible and surface a
        // reconnecting indicator instead of wiping the page.
        setReconnectError(info.message);
      } else {
        setError(info.message);
      }
    } finally {
      setLoading(false);
      setRetrying(false);
    }
  }, [trackingToken]);

  useEffect(() => {
    if (!trackingToken) return;

    let stopped = false;
    let inFlight = false;

    const tick = async () => {
      if (stopped || inFlight) return;
      // Polling stops once the order reaches a terminal state.
      const current = orderRef.current;
      if (current && isTerminalStatus(current.status)) return;
      // Pause while the tab is hidden; the visibility handler refreshes as
      // soon as the customer comes back.
      if (document.hidden) return;
      inFlight = true;
      try {
        await refresh();
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const intervalId = window.setInterval(() => {
      void tick();
    }, POLL_INTERVAL_MS);

    const handleVisibility = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      stopped = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [trackingToken, refresh]);

  const handleRetry = () => {
    setRetrying(true);
    if (!orderRef.current) setLoading(true);
    void refresh();
  };

  // Customer cancellation — offered only while the order is still "New";
  // the backend re-validates atomically, so a kitchen advance in the
  // meantime surfaces here as its 409 message rather than cancelling.
  const handleCancelOrder = async () => {
    setCancelling(true);
    setCancelError("");
    try {
      const updated = await cancelPublicOrder(trackingToken);
      orderRef.current = updated;
      setOrder(updated);
      setConfirmCancel(false);
      setJustCancelled(true);
    } catch (err) {
      setCancelError(toOrderTrackingApiError(err).message);
    } finally {
      setCancelling(false);
    }
  };

  // Per-item cancellation — same "New"-only policy, enforced server-side.
  // The response carries recalculated totals and the parent status (which
  // flips to Cancelled when the last active item goes away).
  const handleCancelItem = async (itemId: string, itemName: string) => {
    setCancellingItemId(itemId);
    setItemCancelError("");
    try {
      const updated = await cancelPublicOrderItem(trackingToken, itemId);
      orderRef.current = updated;
      setOrder(updated);
      setConfirmItemId(null);
      setItemCancelledName(itemName);
    } catch (err) {
      setItemCancelError(toOrderTrackingApiError(err).message);
    } finally {
      setCancellingItemId(null);
    }
  };

  if (!trackingToken) {
    return (
      <PageShell>
        <InvalidState />
      </PageShell>
    );
  }

  if (loading) {
    return (
      <PageShell>
        <LoadingState />
      </PageShell>
    );
  }

  if (invalid) {
    return (
      <PageShell>
        <InvalidState />
      </PageShell>
    );
  }

  if (!order) {
    return (
      <PageShell>
        <ErrorState
          message={error}
          onRetry={handleRetry}
          retrying={retrying}
        />
      </PageShell>
    );
  }

  const cancelled = order.status === "Cancelled";
  const active = !isTerminalStatus(order.status);

  return (
    <PageShell>
      {/* Status summary */}
      <section className="flex flex-col gap-4 rounded-2xl border border-orange-100 bg-white p-5 shadow-sm sm:flex-row sm:items-start sm:justify-between sm:p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-orange-500">
            Your order
          </p>
          <h2 className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900">
            #{order.number}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <QrCode className="h-4 w-4 text-orange-500" />
              Table {order.tableNumber ?? "—"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock3 className="h-4 w-4 text-orange-500" />
              {formatDateTime(order.placedAt)}
            </span>
          </div>
        </div>
        <StatusBadge status={order.status} />
      </section>

      {justCancelled && (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800"
        >
          Order cancelled successfully. The kitchen has been notified.
        </div>
      )}

      {order.status === "New" && (
        <section className="mt-4 rounded-2xl border border-red-100 bg-white p-5 shadow-sm sm:p-6">
          {!confirmCancel ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-slate-600">
                Changed your mind? You can cancel while the kitchen
                hasn&apos;t started preparing it.
              </p>
              <button
                type="button"
                onClick={() => {
                  setCancelError("");
                  setConfirmCancel(true);
                }}
                className="inline-flex shrink-0 items-center justify-center rounded-xl border border-red-200 bg-white px-4 py-2.5 text-sm font-extrabold text-red-600 transition hover:bg-red-50"
              >
                Cancel Order
              </button>
            </div>
          ) : (
            <div>
              <p className="text-sm font-semibold text-slate-800">
                Cancel this order? The kitchen will be notified right away
                and your table will be freed.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={handleCancelOrder}
                  disabled={cancelling}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-500 px-4 py-2.5 text-sm font-extrabold text-white shadow-sm shadow-red-200 transition hover:bg-red-600 disabled:opacity-50"
                >
                  {cancelling ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <XCircle className="h-4 w-4" />
                  )}
                  Yes, cancel order
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCancel(false)}
                  disabled={cancelling}
                  className="inline-flex items-center justify-center rounded-xl border border-orange-200 bg-white px-4 py-2.5 text-sm font-extrabold text-slate-700 transition hover:bg-orange-50 disabled:opacity-50"
                >
                  Keep order
                </button>
              </div>
            </div>
          )}
          {cancelError && (
            <p role="alert" className="mt-3 text-sm font-medium text-red-600">
              {cancelError}
            </p>
          )}
        </section>
      )}

      {reconnectError && (
        <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 animate-pulse text-amber-600" />
            <div>
              <p className="text-sm font-bold text-amber-800">
                Reconnecting...
              </p>
              <p className="text-xs text-amber-700">
                Showing your last known order status. Updates will resume
                automatically.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            disabled={retrying}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-extrabold text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
          >
            {retrying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Retry now
          </button>
        </div>
      )}

      {/* Status timeline / cancelled terminal state */}
      <section className="mt-4 rounded-2xl border border-orange-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-extrabold text-slate-900">
            Order status
          </h3>
          {active && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
              Live
            </span>
          )}
        </div>

        {cancelled ? (
          <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-5">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-100 text-red-600">
                <XCircle className="h-5 w-5" strokeWidth={1.9} />
              </span>
              <div>
                <p className="text-sm font-extrabold text-red-800">
                  Order cancelled
                </p>
                <p className="mt-1 text-sm leading-relaxed text-red-700">
                  This order is no longer being prepared or served. Please talk
                  to our staff if you have any questions.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <StatusTimeline status={order.status} />
        )}
      </section>

      {/* Items + totals */}
      <section className="mt-4 rounded-2xl border border-orange-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-2">
          <ReceiptText className="h-5 w-5 text-orange-500" />
          <h3 className="text-base font-extrabold text-slate-900">
            Your items
          </h3>
        </div>

        {itemCancelledName && (
          <p
            role="status"
            className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800"
          >
            {itemCancelledName} cancelled successfully. Totals updated below.
          </p>
        )}
        {itemCancelError && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700"
          >
            {itemCancelError}
          </p>
        )}

        <ul className="mt-4 divide-y divide-orange-50">
          {order.items.map((item, index) => {
            const itemCancelled = item.status === "Cancelled";
            const canCancelItem = order.status === "New" && !itemCancelled;
            const confirming = confirmItemId === item.id;
            const cancellingThis = cancellingItemId === item.id;
            return (
              <li
                key={item.id ?? `${item.name}-${index}`}
                className="flex items-center justify-between gap-4 py-3"
              >
                <div className="min-w-0">
                  <p
                    className={`truncate text-sm font-bold ${
                      itemCancelled ? "text-slate-400 line-through" : "text-slate-900"
                    }`}
                  >
                    {item.name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatPrice(item.price)} × {item.quantity}
                    {itemCancelled && (
                      <span className="ml-2 inline-flex rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-extrabold text-red-600 ring-1 ring-red-200">
                        Cancelled
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <span
                    className={`text-sm font-extrabold ${
                      itemCancelled ? "text-slate-400" : "text-slate-900"
                    }`}
                  >
                    {formatPrice(item.price * item.quantity)}
                  </span>
                  {canCancelItem &&
                    (confirming ? (
                      <span className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleCancelItem(item.id, item.name)}
                          disabled={cancellingThis}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-500 px-2.5 py-1 text-xs font-extrabold text-white transition hover:bg-red-600 disabled:opacity-50"
                        >
                          {cancellingThis ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          Yes, cancel item
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmItemId(null)}
                          disabled={cancellingThis}
                          className="rounded-lg border border-orange-200 bg-white px-2.5 py-1 text-xs font-extrabold text-slate-700 transition hover:bg-orange-50 disabled:opacity-50"
                        >
                          Keep item
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Cancel ${item.name}`}
                        onClick={() => {
                          setItemCancelError("");
                          setConfirmItemId(item.id);
                        }}
                        className="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-extrabold text-red-600 transition hover:bg-red-50"
                      >
                        Cancel Item
                      </button>
                    ))}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="mt-2 space-y-2 border-t border-orange-50 pt-4">
          <SummaryRow label="Subtotal" value={formatPrice(order.subtotal)} />
          <SummaryRow label="Taxes & fees" value={formatPrice(order.tax)} />
          {order.discount > 0 && (
            <SummaryRow
              label="Discount"
              value={`−${formatPrice(order.discount)}`}
            />
          )}
          <div className="flex items-center justify-between border-t border-dashed border-orange-100 pt-3">
            <span className="text-base font-extrabold text-slate-900">
              Total
            </span>
            <span className="text-xl font-extrabold text-orange-600">
              {formatPrice(order.total)}
            </span>
          </div>
        </div>
      </section>

      <p className="mt-5 text-center text-xs text-slate-400">
        This page updates automatically while your order is active. Keep this
        link to check back anytime.
      </p>
    </PageShell>
  );
};

export default CustomerOrderTracking;
