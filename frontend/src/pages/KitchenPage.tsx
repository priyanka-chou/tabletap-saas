import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Clock3, Flame, Loader2, Timer } from "lucide-react";
import {
  getOrdersPage,
  updateOrderStatus,
  toOrdersApiError,
  type Order,
  type OrderStatus,
} from "../services/ordersApi";
import { getSocket } from "../services/socket";
import { canTransitionOrder, getPrincipalHints } from "../utils/roles";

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

/** Orders per status column (backend-paginated via GET /orders). */
const PAGE_SIZE = 10;

interface ColumnState {
  orders: Order[];
  page: number;
  total: number;
  totalPages: number;
  loading: boolean;
}

const emptyColumn = (): ColumnState => ({
  orders: [],
  page: 1,
  total: 0,
  totalPages: 1,
  loading: true,
});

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
  // Phase 17: role hints gate the advance buttons (UX only — the backend
  // re-checks every transition authoritatively).
  const hints = getPrincipalHints();
  const [columns, setColumns] = useState<Record<KitchenStatus, ColumnState>>(() =>
    Object.fromEntries(COLUMNS.map((c) => [c.status, emptyColumn()])) as Record<
      KitchenStatus,
      ColumnState
    >,
  );
  const [pageError, setPageError] = useState("");
  const [advancing, setAdvancing] = useState<string | null>(null);
  // Payment method + status recorded per order when it is advanced to
  // "Completed". The kitchen staff picks the method (Cash / UPI / Card /
  // Online) and marks the order paid — this is the manual recording of
  // externally-received payments the spec calls for. State is keyed by
  // order id so selecting on one Served card never affects another card,
  // and completing one order clears only its own selection.
  const [paymentByOrder, setPaymentByOrder] = useState<
    Record<string, { paymentMethod: string; paymentStatus: string }>
  >({});
  const setPaymentForOrder = useCallback(
    (
      orderId: string,
      patch: Partial<{ paymentMethod: string; paymentStatus: string }>,
    ) => {
      setPaymentByOrder((prev) => {
        const existing = prev[orderId] ?? { paymentMethod: "", paymentStatus: "" };
        return { ...prev, [orderId]: { ...existing, ...patch } };
      });
    },
    [],
  );
  const clearPaymentForOrder = useCallback((orderId: string) => {
    setPaymentByOrder((prev) => {
      if (!(orderId in prev)) return prev;
      const next = { ...prev };
      delete next[orderId];
      return next;
    });
  }, []);

  // Latest requested page per column + a mirror of column state for socket
  // handlers (registered once), and per-column request sequences so a slow
  // earlier response can never overwrite a newer one.
  const pagesRef = useRef<Record<KitchenStatus, number>>(
    Object.fromEntries(COLUMNS.map((c) => [c.status, 1])) as Record<KitchenStatus, number>,
  );
  const columnsRef = useRef(columns);
  const fetchSeqRef = useRef<Partial<Record<KitchenStatus, number>>>({});
  useEffect(() => {
    columnsRef.current = columns;
  }, [columns]);

  /**
   * Fetch one status column's current page from the backend (server-side
   * pagination — never the full history). If the requested page fell
   * beyond the end (orders moved/cancelled since), clamp to the last
   * page and fetch that instead, so a column never strands on an
   * invalid empty page while orders exist.
   */
  const fetchColumn = useCallback(async (status: KitchenStatus, page: number) => {
    const seq = (fetchSeqRef.current[status] ?? 0) + 1;
    fetchSeqRef.current[status] = seq;
    setColumns((prev) => ({ ...prev, [status]: { ...prev[status], loading: true } }));
    try {
      let data = await getOrdersPage({ status, page, pageSize: PAGE_SIZE });
      if (data.pagination.total > 0 && page > data.pagination.totalPages) {
        data = await getOrdersPage({
          status,
          page: data.pagination.totalPages,
          pageSize: PAGE_SIZE,
        });
      }
      if (fetchSeqRef.current[status] !== seq) return;
      pagesRef.current[status] = data.pagination.page;
      setColumns((prev) => ({
        ...prev,
        [status]: {
          orders: data.orders.filter((o) => o.status !== "Cancelled"),
          page: data.pagination.page,
          total: data.pagination.total,
          totalPages: data.pagination.totalPages,
          loading: false,
        },
      }));
      // Prune stale payment selections: an order fetched in a non-Served
      // column no longer shows payment inputs, so its entry must not linger
      // (e.g. it was completed/cancelled from another client). Entries for
      // orders still in Served are untouched.
      if (status !== "Served") {
        const fetchedIds = data.orders.map((o) => o.id);
        setPaymentByOrder((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const fetchedId of fetchedIds) {
            if (fetchedId in next) {
              delete next[fetchedId];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    } catch (err) {
      if (fetchSeqRef.current[status] !== seq) return;
      setColumns((prev) => ({ ...prev, [status]: { ...prev[status], loading: false } }));
      setPageError(toOrdersApiError(err).message);
    }
  }, []);

  const fetchAllColumns = useCallback(
    async (statuses: KitchenStatus[] = COLUMNS.map((c) => c.status)) => {
      await Promise.all(statuses.map((s) => fetchColumn(s, pagesRef.current[s])));
    },
    [fetchColumn],
  );

  const changePage = useCallback(
    (status: KitchenStatus, page: number) => {
      const totalPages = columnsRef.current[status].totalPages;
      const target = Math.min(Math.max(1, page), Math.max(1, totalPages));
      pagesRef.current[status] = target;
      void fetchColumn(status, target);
    },
    [fetchColumn],
  );

  useEffect(() => {
    void fetchAllColumns();
  }, [fetchAllColumns]);

  // ── Real-time updates ─────────────────────────────────────────────────
  // REST remains the source of truth: socket events trigger a refetch of
  // the affected column(s) at their current pages, so pagination, totals,
  // and clamping always reflect the server's slices (no client-side
  // splicing that could duplicate orders across pages).
  useEffect(() => {
    const socket = getSocket();

    const refreshForOrder = (orderId: string, destStatus?: string) => {
      const current = columnsRef.current;
      const source = COLUMNS.map((c) => c.status).find((s) =>
        current[s].orders.some((o) => o.id === orderId),
      );
      const targets = new Set<KitchenStatus>();
      if (source) targets.add(source);
      if (destStatus && COLUMNS.some((c) => c.status === destStatus)) {
        targets.add(destStatus as KitchenStatus);
      }
      if (targets.size === 0) targets.add("New");
      void fetchAllColumns([...targets]);
    };

    const onNewOrder = (order: Order) => {
      if (order?.status === "New") void fetchColumn("New", pagesRef.current.New);
    };

    const onStatus = (payload: { orderId: string; status: OrderStatus }) => {
      refreshForOrder(payload.orderId, payload.status);
    };

    // A customer cancelled one line item (full updated order payload):
    // refresh its column — fetchColumn also clamps if the parent order
    // flipped to Cancelled and left the column.
    const onItemCancelled = (order: Order) => {
      if (!order || !Array.isArray(order.items)) {
        void fetchAllColumns();
        return;
      }
      refreshForOrder(order.id, order.status);
    };

    // On (re)connect, refetch every column: events emitted while this
    // client was disconnected are gone (the server does not replay), and
    // only a fresh REST read reflects what changed meanwhile. The initial
    // mount fetch and this overlap safely — per-column sequence guards
    // discard stale responses.
    const onConnect = () => {
      void fetchAllColumns();
    };

    socket.on("connect", onConnect);
    socket.on("order:new", onNewOrder);
    socket.on("order:status", onStatus);
    socket.on("order:item-cancelled", onItemCancelled);

    return () => {
      socket.off("connect", onConnect);
      socket.off("order:new", onNewOrder);
      socket.off("order:status", onStatus);
      socket.off("order:item-cancelled", onItemCancelled);
    };
  }, [fetchAllColumns, fetchColumn]);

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

    if (!canTransitionOrder(hints, current, next)) {
      setPageError("You do not have permission to perform this status transition");
      return;
    }

    setAdvancing(order.id);
    try {
      const payment = paymentByOrder[order.id];
      const extra =
        next === "Completed"
          ? {
              paymentMethod: payment?.paymentMethod ?? "",
              paymentStatus: payment?.paymentStatus || "Paid",
            }
          : undefined;
      await updateOrderStatus(order.id, next, extra);
      // Refetch the source and destination columns at their current pages
      // (with clamping) so counts, slices, and totals stay consistent —
      // never splice the response into a paginated slice client-side.
      await Promise.all([
        fetchColumn(current as KitchenStatus, pagesRef.current[current as KitchenStatus]),
        fetchColumn(next as KitchenStatus, pagesRef.current[next as KitchenStatus]),
      ]);
      // Clear only this order's payment selection after a successful
      // completion; selections on other Served cards are untouched.
      if (next === "Completed") {
        clearPaymentForOrder(order.id);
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
            onClick={() => void fetchAllColumns()}
            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* KDS columns */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {COLUMNS.map(({ status, accent, label }) => {
          // Each column shows one server-paginated slice for its status.
          // No collapse of Served into Completed; distinct stages.
          const column = columns[status];
          const columnOrders = column.orders;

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
                <span className="grid h-6 min-w-6 place-items-center rounded-full bg-white/20 px-1 text-xs font-bold">
                  {column.total}
                </span>
              </div>

              {/* Cards */}
              <div className="flex-1 space-y-3 p-3">
                {column.loading && columnOrders.length === 0 ? (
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
                        {(order.items ?? []).map((item) => {
                          const cancelled = item.status === "Cancelled";
                          return (
                            <li
                              key={item.id}
                              className="flex items-center justify-between text-sm"
                            >
                              <span
                                className={
                                  cancelled
                                    ? "text-slate-400 line-through"
                                    : "text-slate-700"
                                }
                              >
                                {item.name}
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                {cancelled && (
                                  <span className="rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] font-extrabold text-red-600 ring-1 ring-red-200">
                                    Cancelled
                                  </span>
                                )}
                                <span
                                  className={
                                    cancelled
                                      ? "font-bold text-slate-400"
                                      : "font-bold text-slate-900"
                                  }
                                >
                                  x{item.quantity}
                                </span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>

                      <div className="mt-2 flex items-center justify-between border-t border-orange-100 pt-2">
                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                          <Clock3 className="h-3.5 w-3.5" />
                          {formatTime(order.placedAt)}
                        </span>

                        {advancing === order.id ? (
                          <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
                        ) : order.status !== "Completed" &&
                          canTransitionOrder(
                            hints,
                            order.status,
                            nextLabelFor(order.status),
                          ) ? (
                          <div className="w-full space-y-1.5">
                            {/* Payment-recording inputs — only relevant when
                                the order is about to be advanced to
                                "Completed". They stay hidden for earlier
                                transitions so the kitchen board does not
                                get cluttered. */}
                            {order.status === "Served" && (
                              <>
                                <select
                                  value={paymentByOrder[order.id]?.paymentMethod ?? ""}
                                  onChange={(e) =>
                                    setPaymentForOrder(order.id, {
                                      paymentMethod: e.target.value,
                                    })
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
                                  value={paymentByOrder[order.id]?.paymentStatus ?? ""}
                                  onChange={(e) =>
                                    setPaymentForOrder(order.id, {
                                      paymentStatus: e.target.value,
                                    })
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

              {/* Per-column pagination */}
              <div className="mt-auto flex items-center justify-between gap-2 border-t border-orange-50 px-3 py-2">
                <button
                  type="button"
                  aria-label={`Previous ${label} page`}
                  disabled={column.page <= 1 || column.loading}
                  onClick={() => changePage(status, column.page - 1)}
                  className="rounded-lg border border-orange-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 transition hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Prev
                </button>
                <span className="text-center text-[11px] font-semibold text-slate-500">
                  {column.total} order{column.total === 1 ? "" : "s"} · Page{" "}
                  {column.page} of {column.totalPages}
                  {column.loading && columnOrders.length > 0 ? " · Loading…" : ""}
                </span>
                <button
                  type="button"
                  aria-label={`Next ${label} page`}
                  disabled={column.page >= column.totalPages || column.loading}
                  onClick={() => changePage(status, column.page + 1)}
                  className="rounded-lg border border-orange-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 transition hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Next
                </button>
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
