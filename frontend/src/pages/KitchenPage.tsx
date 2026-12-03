import {
  useCallback,
  useEffect,
  useState,
} from "react";
import { Clock3, Flame, Loader2, Timer } from "lucide-react";
import {
  getOrders,
  updateOrderStatus,
  toOrdersApiError,
  type Order,
  type OrderStatus,
} from "../services/ordersApi";
import { getSocket } from "../services/socket";

// ── Types ────────────────────────────────────────────────────────────────

type KitchenStatus = "New" | "Preparing" | "Ready" | "Served" | "Completed";

// ── Constants ─────────────────────────────────────────────────────────────

const COLUMNS: { status: KitchenStatus; accent: string; label: string }[] = [
  { status: "New", accent: "bg-sky-500", label: "New" },
  { status: "Preparing", accent: "bg-amber-500", label: "Preparing" },
  { status: "Ready", accent: "bg-emerald-500", label: "Ready" },
  { status: "Served", accent: "bg-teal-500", label: "Served" },
  { status: "Completed", accent: "bg-slate-400", label: "Completed" },
];

const formatTime = (iso: string): string => {
  try {
    return new Date(iso).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
};

// ── Page ──────────────────────────────────────────────────────────────────

const KitchenPage = () => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [advancing, setAdvancing] = useState<string | null>(null);
  // Payment method + status recorded when an order is advanced to
  // "Completed". The kitchen staff picks the method (Cash / UPI / Card /
  // Online) and marks the order paid — this is the manual recording of
  // externally-received payments the spec calls for.
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");

  const fetchOrders = useCallback(() => {
    setLoading(true);
    setPageError("");
    // Kitchen shows all orders that are still in the active pipeline plus
    // recent completed ones. We fetch the most recent orders and let the
    // UI group them by status.
    getOrders({ limit: 50 })
      .then((data) => {
        setOrders(
          data.filter((o) => o.status !== "Cancelled"),
        );
      })
      .catch((err) => setPageError(toOrdersApiError(err).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // ── Real-time updates ─────────────────────────────────────────────────
  // REST (fetchOrders) remains the source of truth on mount; the socket
  // layer applies live deltas afterwards. The board groups by `status`,
  // so a status event moves an order between columns automatically.
  useEffect(() => {
    const socket = getSocket();

    const onNewOrder = (order: Order) => {
      // Kitchen hides Cancelled orders; a fresh order is "New", so it
      // belongs on the board. Guard against duplicates.
      setOrders((prev) =>
        prev.some((o) => o.id === order.id) ? prev : [order, ...prev],
      );
    };

    const onStatus = (payload: { orderId: string; status: OrderStatus }) => {
      setOrders((prev) =>
        prev.map((o) =>
          o.id === payload.orderId ? { ...o, status: payload.status } : o,
        ),
      );
    };

    socket.on("order:new", onNewOrder);
    socket.on("order:status", onStatus);

    return () => {
      socket.off("order:new", onNewOrder);
      socket.off("order:status", onStatus);
    };
  }, []);

  /**
   * Advance an order to the next status in the kitchen workflow.
   * Full chain: New → Preparing → Ready → Served → Completed.
   * Each click moves the order exactly one step forward.
   *
   * When advancing to "Completed", the kitchen staff records how the
   * customer paid (cash / UPI / card / online) and whether the payment
   * was received — this is the manual payment-recording flow the spec
   * calls for (no online gateway).
   */
  const advanceOrder = async (order: Order) => {
    const current = order.status as OrderStatus;
    let next: OrderStatus;
    if (current === "New") next = "Preparing";
    else if (current === "Preparing") next = "Ready";
    else if (current === "Ready") next = "Served";
    else if (current === "Served") next = "Completed";
    else return; // terminal or unknown

    setAdvancing(order.id);
    try {
      const extra =
        next === "Completed"
          ? { paymentMethod, paymentStatus: paymentStatus || "Paid" }
          : undefined;
      const updated = await updateOrderStatus(order.id, next, extra);
      // Guard against a sparse response (missing items/table) that would
      // otherwise crash the card render and blank the screen.
      if (!updated || !Array.isArray(updated.items) || !updated.table) {
        // Fall back to a full re-fetch so the board always has complete rows.
        fetchOrders();
        return;
      }
      setOrders((prev) =>
        prev.map((o) => (o.id === order.id ? updated : o)),
      );
      // Reset the payment fields after a successful completion so the
      // next order the kitchen advances starts clean.
      if (next === "Completed") {
        setPaymentMethod("");
        setPaymentStatus("");
      }
    } catch (err) {
      setPageError(toOrdersApiError(err).message);
    } finally {
      setAdvancing(null);
    }
  };

  const nextLabelFor = (current: OrderStatus): string => {
    switch (current) {
      case "New":
        return "Preparing";
      case "Preparing":
        return "Ready";
      case "Ready":
        return "Served";
      case "Served":
        return "Completed";
      default:
        return "";
    }
  };

  return (
    <>
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
          Kitchen
        </h1>
        <p className="mt-1 text-base text-slate-600">
          Live order tracking for the kitchen team
        </p>
      </div>

      {pageError && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={fetchOrders}
            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* KDS columns */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {COLUMNS.map(({ status, accent, label }) => {
          // Each order belongs to exactly one column — the column that
          // matches its current status. No collapse of Served into
          // Completed; the two are distinct pipeline stages.
          const columnOrders = orders.filter(
            (order) => order.status === status,
          );

          return (
            <section
              key={status}
              aria-label={`${label} orders`}
              className="flex min-h-[200px] flex-col rounded-2xl border border-orange-100 bg-white shadow-sm"
            >
              {/* Column header */}
              <div
                className={`flex items-center justify-between rounded-t-2xl px-4 py-3 ${accent} text-white`}
              >
                <span className="text-sm font-extrabold uppercase tracking-wider">
                  {label}
                </span>
                <span className="grid h-6 w-6 place-items-center rounded-full bg-white/20 text-xs font-bold">
                  {columnOrders.length}
                </span>
              </div>

              {/* Cards */}
              <div className="flex-1 space-y-3 p-3">
                {loading ? (
                  <div className="flex items-center justify-center py-6">
                    <Loader2 className="h-5 w-5 animate-spin text-orange-400" />
                  </div>
                ) : columnOrders.length === 0 ? (
                  <p className="py-6 text-center text-xs font-medium text-slate-400">
                    No orders
                  </p>
                ) : (
                  columnOrders.map((order) => (
                    <article
                      key={order.id}
                      className="rounded-xl border border-orange-50 bg-orange-50/40 p-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-extrabold text-slate-900">
                          #{order.number}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">
                          Table {order.table?.number ?? "—"}
                        </span>
                      </div>

                      <ul className="mt-2 space-y-1">
                        {(order.items ?? []).map((item) => (
                          <li
                            key={item.id}
                            className="flex items-center justify-between text-sm"
                          >
                            <span className="text-slate-700">{item.name}</span>
                            <span className="font-bold text-slate-900">
                              x{item.quantity}
                            </span>
                          </li>
                        ))}
                      </ul>

                      <div className="mt-2 flex items-center justify-between border-t border-orange-100 pt-2">
                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                          <Clock3 className="h-3.5 w-3.5" />
                          {formatTime(order.placedAt)}
                        </span>

                        {advancing === order.id ? (
                          <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
                        ) : order.status !== "Completed" ? (
                          <div className="w-full space-y-1.5">
                            {/* Payment-recording inputs — only relevant when
                                the order is about to be advanced to
                                "Completed". They stay hidden for earlier
                                transitions so the kitchen board does not
                                get cluttered. */}
                            {order.status === "Served" && (
                              <>
                                <select
                                  value={paymentMethod}
                                  onChange={(e) =>
                                    setPaymentMethod(e.target.value)
                                  }
                                  aria-label="Payment method"
                                  className="w-full rounded-lg border border-orange-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus:border-orange-400 focus:ring-1 focus:ring-orange-200"
                                >
                                  <option value="">Payment method…</option>
                                  <option value="Cash">Cash</option>
                                  <option value="UPI">UPI</option>
                                  <option value="Card">Card</option>
                                  <option value="Online">Online</option>
                                  <option value="Other">Other</option>
                                </select>
                                <select
                                  value={paymentStatus}
                                  onChange={(e) =>
                                    setPaymentStatus(e.target.value)
                                  }
                                  aria-label="Payment status"
                                  className="w-full rounded-lg border border-orange-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus:border-orange-400 focus:ring-1 focus:ring-orange-200"
                                >
                                  <option value="Paid">Paid</option>
                                  <option value="Unpaid">Unpaid</option>
                                  <option value="Partial">Partial</option>
                                </select>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => advanceOrder(order)}
                              className="w-full rounded-lg bg-orange-500 px-2.5 py-1 text-xs font-bold text-white shadow-sm transition hover:bg-orange-600"
                            >
                              Move to {nextLabelFor(order.status)}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </article>
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* Hidden icons kept for future use */}
      <span className="hidden">
        <Flame className="h-0 w-0" />
        <Timer className="h-0 w-0" />
      </span>
    </>
  );
};

export default KitchenPage;
