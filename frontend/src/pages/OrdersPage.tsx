import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Clock3,
  Loader2,
  Package,
  Plus,
  Printer,
  X,
} from "lucide-react";
import type { MouseEvent } from "react";
import {
  getOrdersPage,
  createOrder,
  updateOrderStatus,
  toOrdersApiError,
  type Order,
  type OrderStatus,
  type CreateOrderInput,
  type PaginatedOrders,
} from "../services/ordersApi";
import { getTables, type Table } from "../services/tablesApi";
import { getMenuItems, type MenuItem } from "../services/menuApi";
import { getSocket } from "../services/socket";
import OrderReceipt from "../components/Restaurant/OrderReceipt";
import useAuthUser from "../hooks/useAuthUser";
import Toast from "../components/ui/Toast";

// Reusable print helpers shared with the receipt. The receipt is rendered
// inside an element tagged `.no-print`; @media print rules (in index.css)
// hide that wrapper plus all app chrome and show only the #print-receipt
// node, so a single window.print() yields a clean, receipt-only page.

// The restaurant name for the receipt header comes from the same
// /auth/me source the app shell already uses — no extra data fetching.

// ── Constants ─────────────────────────────────────────────────────────────

const STATUS_ORDER: OrderStatus[] = [
  "New",
  "Preparing",
  "Ready",
  "Served",
  "Completed",
  "Cancelled",
];

const STATUS_STYLES: Record<OrderStatus, string> = {
  New: "bg-sky-50 text-sky-700",
  Preparing: "bg-amber-50 text-amber-700",
  Ready: "bg-orange-50 text-orange-700",
  Served: "bg-emerald-50 text-emerald-700",
  Completed: "bg-slate-100 text-slate-600",
  Cancelled: "bg-red-50 text-red-700",
};

/** Statuses from which the restaurant may cancel/reject the order. */
const CANCELLABLE_STATUSES: OrderStatus[] = [
  "New",
  "Preparing",
  "Ready",
  "Served",
];

const cancelLabelFor = (status: OrderStatus) =>
  status === "New" ? "Reject order" : "Cancel order";

const formatInr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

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

// ── New Order modal state ─────────────────────────────────────────────────

type NewOrderItem = {
  menuItemId: string;
  name: string;
  quantity: number;
  price: number;
};

// ── Idempotency helper ───────────────────────────────────────────────────
// Mint a 32-hex-char token (128 bits) from the browser's CSPRNG. The
// backend treats it as an opaque unique string; a retry / double-tap with
// the same key resolves to the already-created order instead of duplicating.
function randomOrderKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Page ──────────────────────────────────────────────────────────────────

const OrdersPage = () => {
  const { user } = useAuthUser();
  const [orders, setOrders] = useState<Order[]>([]);
  // Synchronous mirror of `orders` for dedupe checks inside socket handlers
  // (their closures can be stale between renders).
  const ordersRef = useRef<Order[]>([]);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "All">("All");
  const [expandedOrder, setExpandedOrder] = useState<string | null>(null);

  // Pagination + date-range state. The backend paginates when `page`/
  // `pageSize` are supplied; date filters narrow to a `placedAt` range.
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // New order modal
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderError, setOrderError] = useState("");
  const [newItems, setNewItems] = useState<NewOrderItem[]>([]);
  const [selectedTable, setSelectedTable] = useState("");
  const [tables, setTables] = useState<Table[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [selectedMenuItem, setSelectedMenuItem] = useState("");
  // Idempotency token, minted once per logical order. Reused on retry /
  // double-tap so the backend never creates a second row for the same
  // logical "New Order". Reset to null on successful creation so the next
  // modal-open gets a fresh key.
  const orderKeyRef = useRef<string | null>(null);

  // Confirmation dialog for reject/cancel actions.
  const [confirmOrder, setConfirmOrder] = useState<{
    id: string;
    number: number;
    action: "reject" | "cancel";
  } | null>(null);

  // Per-order rejection/cancellation in-flight ids. Prevents duplicate
  // submissions when the user taps the same action twice.
  const [cancellingIds, setCancellingIds] = useState<Set<string>>(new Set());

  // Transient success/error toast.
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);

  const isCancelling = (id: string) => cancellingIds.has(id);

  const fetchOrders = useCallback(() => {
    setLoading(true);
    setPageError("");
    getOrdersPage({
      status: statusFilter === "All" ? undefined : statusFilter,
      page,
      pageSize,
      from: dateFrom || undefined,
      to: dateTo || undefined,
    })
      .then((result: PaginatedOrders) => {
        setOrders(result.orders);
        setTotal(result.pagination.total);
        setTotalPages(result.pagination.totalPages);
      })
      .catch((err) => setPageError(toOrdersApiError(err).message))
      .finally(() => setLoading(false));
  }, [statusFilter, page, pageSize, dateFrom, dateTo]);

  useEffect(() => {
    let active = true;
    getOrdersPage({
      status: statusFilter === "All" ? undefined : statusFilter,
      page,
      pageSize,
      from: dateFrom || undefined,
      to: dateTo || undefined,
    })
      .then((result: PaginatedOrders) => {
        if (!active) return;
        setOrders(result.orders);
        setTotal(result.pagination.total);
        setTotalPages(result.pagination.totalPages);
      })
      .catch((err) => {
        if (active) setPageError(toOrdersApiError(err).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter, page, pageSize, dateFrom, dateTo]);

  // Load tables + menu items for the new order modal.
  useEffect(() => {
    if (!showNewOrder) return;
    getTables().then(setTables).catch(() => {});
    getMenuItems().then(setMenuItems).catch(() => {});
  }, [showNewOrder]);

  // ── Real-time updates ─────────────────────────────────────────────────
  // REST (fetchOrders) remains the source of truth on mount; the socket
  // layer applies live deltas afterwards. Listeners are registered on
  // mount and removed on unmount so navigation never accumulates handlers
  // or spawns extra connections.
  useEffect(() => {
    const socket = getSocket();

    const onNewOrder = (order: Order) => {
      // Only prepend on page 1 so a new order doesn't appear while the user
      // is browsing an earlier page. (It will show when they navigate
      // back to page 1.)
      if (page !== 1) return;
      // Skip if the order is already present (avoids duplicates when the
      // user just created it locally or another tab already added it).
      // Checked against the ref mirror so the total only moves when a row
      // is actually inserted (state updaters must stay pure).
      if (ordersRef.current.some((o) => o.id === order.id)) return;
      setOrders((prev) =>
        prev.some((o) => o.id === order.id) ? prev : [order, ...prev],
      );
      setTotal((prevTotal) => {
        const nextTotal = prevTotal + 1;
        setTotalPages(Math.max(1, Math.ceil(nextTotal / pageSize)));
        return nextTotal;
      });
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
  }, [page, pageSize]);

  const toggleDetail = (id: string) => {
    setExpandedOrder((prev) => (prev === id ? null : id));
  };

  // Print the receipt for the order currently in the expanded-details view.
  // We only call the native print dialog; the @media print rules decide what
  // ends up on paper, so there is no separate print page or data fetch.
  const handlePrintReceipt = (event: MouseEvent) => {
    event.stopPropagation();
    window.print();
  };

  const addNewItem = () => {
    if (!selectedMenuItem) return;
    const menu = menuItems.find((item) => item.id === selectedMenuItem);
    if (!menu) return;
    setNewItems((prev) => {
      const existing = prev.find((i) => i.menuItemId === menu.id);
      if (existing) {
        return prev.map((i) =>
          i.menuItemId === menu.id
            ? { ...i, quantity: i.quantity + 1 }
            : i,
        );
      }
      return [
        ...prev,
        {
          menuItemId: menu.id,
          name: menu.name,
          quantity: 1,
          price: menu.price,
        },
      ];
    });
    setSelectedMenuItem("");
  };

  const removeItem = (menuItemId: string) => {
    setNewItems((prev) => prev.filter((i) => i.menuItemId !== menuItemId));
  };

  const handleCreateOrder = async (event: FormEvent) => {
    event.preventDefault();
    if (newItems.length === 0) {
      setOrderError("Add at least one item to the order.");
      return;
    }
    setSavingOrder(true);
    setOrderError("");
    // Mint a fresh idempotency key only when this is a *new* logical order
    // (the modal was just opened). A retry within the same modal session
    // reuses the existing key so the backend never duplicates.
    if (!orderKeyRef.current) {
      orderKeyRef.current = randomOrderKey();
    }
    try {
      const payload: CreateOrderInput = {
        tableId: selectedTable || null,
        items: newItems,
        orderKey: orderKeyRef.current,
      };
      await createOrder(payload);
      setShowNewOrder(false);
      setNewItems([]);
      setSelectedTable("");
      orderKeyRef.current = null;
      // A new order lands at the top, so jump to page 1 and refetch so the
      // total count + new order both reflect it.
      setPage(1);
      fetchOrders();
    } catch (err) {
      setOrderError(toOrdersApiError(err).message);
    } finally {
      setSavingOrder(false);
    }
  };

  // ── Reject / cancel ───────────────────────────────────────────────
  // Rejection (a "New" order) and cancellation (any non-terminal order) both
  // move the order to "Cancelled" via the existing PATCH /orders/:id/status
  // endpoint. A confirmation dialog guards against accidental taps; a
  // per-order in-flight flag prevents duplicate submissions.

  const requestCancel = (order: Order) => {
    if (!CANCELLABLE_STATUSES.includes(order.status)) return;
    setConfirmOrder({
      id: order.id,
      number: order.number,
      action: order.status === "New" ? "reject" : "cancel",
    });
  };

  const handleConfirmCancel = async () => {
    if (!confirmOrder) return;
    const { id, action } = confirmOrder;

    setCancellingIds(prev => new Set([...prev, id]));
    setConfirmOrder(null);
    try {
      await updateOrderStatus(id, "Cancelled");

      // Optimistic update — the socket "order:status" event will arrive
      // shortly and set the same value, so this is idempotent.
      setOrders(prev =>
        prev.map(o => (o.id === id ? { ...o, status: "Cancelled" } : o)),
      );

      setToast({
        message: action === "reject" ? "Order rejected." : "Order cancelled.",
        type: "success",
      });
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      setToast({ message: toOrdersApiError(err).message, type: "error" });
      setTimeout(() => setToast(null), 4000);
    } finally {
      setCancellingIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const dismissConfirm = () => setConfirmOrder(null);

  const dismissToast = () => setToast(null);

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
            Orders
          </h1>
          <p className="mt-1 text-base text-slate-600">
            Track and manage all restaurant orders
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowNewOrder(true);
            setNewItems([]);
            setSelectedTable("");
            setOrderError("");
            orderKeyRef.current = null;
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
        >
          <Plus className="h-4 w-4" />
          New Order
        </button>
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

      {toast && (
        <div className="mt-4">
          <Toast message={toast.message} type={toast.type} onClose={dismissToast} />
        </div>
      )}

      {/* Confirm reject / cancel */}
      {confirmOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm order action"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={dismissConfirm}
            aria-hidden="true"
          />
          <div className="relative z-10 max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertCircle className="mx-0.5 h-6 w-6 text-red-600 shrink-0" />
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  {confirmOrder.action === "reject"
                    ? "Reject this order?"
                    : "Cancel this order?"}
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  This will move order #{confirmOrder.number} to
                  Cancelled and cannot be undone.
                </p>
              </div>
            </div>
            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={dismissConfirm}
                className="flex-1 rounded-xl border border-orange-200 bg-white py-2.5 text-sm font-bold text-slate-700 transition hover:bg-orange-50 disabled:opacity-50"
              >
                No, keep it
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={isCancelling(confirmOrder.id)}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white shadow-lg shadow-red-200 transition hover:bg-red-700 disabled:opacity-50"
              >
                {isCancelling(confirmOrder.id) ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  confirmOrder.action === "reject" ? "Yes, reject" : "Yes, cancel"
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Status filter */}
      <div className="mt-6 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => { setStatusFilter("All"); setPage(1); }}
          className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
            statusFilter === "All"
              ? "bg-orange-500 text-white shadow-sm"
              : "border border-orange-100 bg-white text-slate-600 hover:bg-orange-50"
          }`}
        >
          All
        </button>
        {STATUS_ORDER.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => { setStatusFilter(status); setPage(1); }}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
              statusFilter === status
                ? "bg-orange-500 text-white shadow-sm"
                : "border border-orange-100 bg-white text-slate-600 hover:bg-orange-50"
            }`}
          >
            {status}
          </button>
        ))}
      </div>

      {/* Date range filter */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <span className="text-xs font-medium text-slate-500">From</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
            className="rounded-lg border border-orange-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
          />
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <span className="text-xs font-medium text-slate-500">To</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
            className="rounded-lg border border-orange-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
          />
        </label>
        {(dateFrom || dateTo) && (
          <button
            type="button"
            onClick={() => {
              setDateFrom("");
              setDateTo("");
              setPage(1);
            }}
            className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-orange-50"
          >
            Clear dates
          </button>
        )}
        <span className="ml-auto text-xs font-medium text-slate-500">
          {total} order{total === 1 ? "" : "s"}
        </span>
      </div>

      {/* Orders list */}
      <div className="mt-6 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center rounded-2xl border border-orange-100 bg-white p-10 shadow-sm">
            <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
            <span className="ml-2.5 text-sm font-semibold text-slate-500">
              Loading orders...
            </span>
          </div>
        ) : orders.length === 0 ? (
          <div className="rounded-2xl border border-orange-100 bg-white p-10 text-center shadow-sm">
            <Package className="mx-auto h-10 w-10 text-orange-200" />
            <p className="mt-3 text-sm font-semibold text-slate-500">
              No orders found.
            </p>
          </div>
        ) : (
          orders.map((order) => {
            const isExpanded = expandedOrder === order.id;
            // Tag the card so @media print can hide every card except the
            // one being printed (the expanded one). The .order-printing
            // class is applied only to the card whose details are open.
            const orderCardClass = [
              "order-card",
              "rounded-2xl border border-orange-100 bg-white p-4 shadow-sm transition hover:shadow-md sm:p-5",
              isExpanded ? "order-printing" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <article
                key={order.id}
                className={orderCardClass}
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="text-sm font-extrabold text-slate-900">
                    #{order.number}
                  </span>

                  <span className="inline-flex items-center gap-1.5 text-sm text-slate-500">
                    Table {order.table?.number ?? "—"}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_STYLES[order.status]}`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {order.status}
                  </span>

                  {CANCELLABLE_STATUSES.includes(order.status) ? (
                    isCancelling(order.id) ? (
                      <Loader2 className="h-3 w-3 animate-spin text-red-600" />
                    ) : (
                      <button
                        type="button"
                        onClick={() => requestCancel(order)}
                        aria-label={cancelLabelFor(order.status)}
                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                      >
                        {order.status === "New" ? "Reject" : "Cancel"}
                      </button>
                    )
                  ) : null}

                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                    <Clock3 className="h-3.5 w-3.5" />
                    {formatTime(order.placedAt)}
                  </span>

                  <span className="ml-auto text-base font-extrabold text-slate-900">
                    {formatInr(order.total)}
                  </span>

                  <button
                    type="button"
                    onClick={() => toggleDetail(order.id)}
                    aria-label={
                      isExpanded ? "Hide order details" : "Show order details"
                    }
                    aria-expanded={isExpanded}
                    className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
                  >
                    {isExpanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {isExpanded && (
                  <div className="order-detail mt-3 border-t border-orange-50 pt-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">
                        Items
                      </p>
                      {/* Print action lives in the order-detail flow. The
                          button is tagged .no-print so it never appears on
                          the printed page (only the receipt does). */}
                      <button
                        type="button"
                        onClick={handlePrintReceipt}
                        className="no-print inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 transition hover:bg-orange-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Print Receipt
                      </button>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {order.items.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center justify-between text-sm"
                        >
                          <span className="text-slate-700">
                            {item.quantity}x {item.name}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {formatInr(item.price * item.quantity)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    {/* The receipt is rendered only for the expanded order.
                        @media print hides every other order card and the
                        items list around the receipt, leaving ONLY this
                        receipt on paper. */}
                    <div className="mt-4">
                      <OrderReceipt
                        order={order}
                        restaurantName={user?.restaurantName}
                      />
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1 || loading}
            className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-orange-50 disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-xs font-semibold text-slate-600">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages || loading}
            className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-orange-50 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}

      {/* New Order modal */}
      {showNewOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create new order"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={() => !savingOrder && setShowNewOrder(false)}
            aria-hidden="true"
          />

          <div className="relative z-10 max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-slate-900">
                New Order
              </h2>
              <button
                type="button"
                onClick={() => setShowNewOrder(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateOrder} className="mt-5 space-y-4">
              <div>
                <label htmlFor="order-table" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Table (optional)
                </label>
                <select
                  id="order-table"
                  value={selectedTable}
                  onChange={(event) => setSelectedTable(event.target.value)}
                  className="w-full rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                >
                  <option value="">No table</option>
                  {tables.map((table) => (
                    <option key={table.id} value={table.id}>
                      Table {table.number} ({table.capacity} seats)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Add items
                </label>
                <div className="flex gap-2">
                  <select
                    value={selectedMenuItem}
                    onChange={(event) =>
                      setSelectedMenuItem(event.target.value)
                    }
                    className="flex-1 rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                  >
                    <option value="">Select an item...</option>
                    {menuItems
                      .filter((item) => item.available)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} — {formatInr(item.price)}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={addNewItem}
                    disabled={!selectedMenuItem}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-500 text-white transition hover:bg-orange-600 disabled:opacity-40"
                    aria-label="Add item"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>

                {newItems.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {newItems.map((item) => (
                      <li
                        key={item.menuItemId}
                        className="flex items-center justify-between rounded-lg bg-orange-50/50 px-3 py-2 text-sm"
                      >
                        <span className="font-semibold text-slate-900">
                          {item.quantity}x {item.name}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {formatInr(item.price * item.quantity)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeItem(item.menuItemId)}
                            className="text-slate-400 hover:text-red-500"
                            aria-label={`Remove ${item.name}`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {orderError && (
                <p role="alert" className="text-sm font-medium text-red-600">
                  {orderError}
                </p>
              )}

              <div className="flex gap-3 border-t border-orange-50 pt-4">
                <button
                  type="button"
                  disabled={savingOrder}
                  onClick={() => setShowNewOrder(false)}
                  className="flex-1 rounded-xl border border-orange-200 bg-white py-2.5 text-sm font-bold text-slate-700 transition hover:bg-orange-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingOrder}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 disabled:opacity-50"
                >
                  {savingOrder && <Loader2 className="h-4 w-4 animate-spin" />}
                  {savingOrder ? "Creating..." : "Create Order"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};

export default OrdersPage;
