import type { Order } from "../../services/ordersApi";

// ── Print receipt ─────────────────────────────────────────────────────────
// A compact, print-friendly receipt for a single restaurant order.
//
// It reuses the existing `Order` type from ordersApi (fetched via the normal
// REST endpoints), so no duplicate API client or data model is introduced.
// All the figures it shows (subtotal, tax, discount, total) come straight
// from the order returned by the backend — nothing is recomputed here.
//
// The component is wrapped in a container tagged with the `no-print` class
// so that, when `window.print()` is called, the global @media print rules
// hide every sibling of this element (sidebar, header, filters, the "Print
// Receipt" button itself) and leave only the receipt on the paper.

type OrderReceiptProps = {
  order: Order;
  /** Restaurant name shown in the receipt header (from the auth user). */
  restaurantName?: string | null;
};

/** Currency formatting, shared with the Orders page (INR, no decimals). */
const formatInr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

/** Human-readable date + time for the receipt line. */
const formatDateTime = (iso: string): string => {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return "";
  }
};

/** A single line in the receipt total block. */
const TotalRow = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-center justify-between py-0.5 text-sm">
    <span className="text-slate-500">{label}</span>
    <span className="font-semibold text-slate-900">{value}</span>
  </div>
);

const OrderReceipt = ({ order, restaurantName }: OrderReceiptProps) => {
  // Table number is optional; show a friendly fallback when the order was
  // not tied to a table.
  const tableNumber = order.table?.number;

  return (
    <div
      id="print-receipt"
      className="mx-auto max-w-md bg-white px-6 py-6 text-slate-900 shadow-sm"
    >
      {/* Restaurant + receipt title */}
      <div className="text-center">
        <p className="text-lg font-extrabold tracking-tight">
          {restaurantName?.trim() ? restaurantName : "TableTap"}
        </p>
        <p className="mt-1 text-xs font-semibold uppercase tracking-widest text-slate-400">
          Receipt
        </p>
      </div>

      {/* Meta block: order number / id / table / date-time / status */}
      <dl className="mt-4 space-y-1 text-xs text-slate-600">
        <div className="flex justify-between">
          <dt className="text-slate-400">Order</dt>
          <dd className="font-semibold text-slate-700">
            #{order.number}
            <span className="ml-1 text-slate-400">({order.id})</span>
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-400">Table</dt>
          <dd className="font-semibold text-slate-700">
            {tableNumber !== undefined ? `Table ${tableNumber}` : "No table"}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-400">Date</dt>
          <dd className="font-semibold text-slate-700">
            {formatDateTime(order.placedAt)}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-400">Status</dt>
          <dd className="font-semibold text-slate-700">{order.status}</dd>
        </div>
        {/* Payment information — required by the printable-receipt spec.
            Shown only when the order has a recorded payment method (the
            owner records it when advancing the order to Completed via
            the kitchen / orders page, or when a customer pays at the table
            after ordering). */}
        {order.paymentMethod && (
          <div className="flex justify-between">
            <dt className="text-slate-400">Payment</dt>
            <dd className="font-semibold text-slate-700">
              {order.paymentMethod}
              {order.paymentStatus ? ` · ${order.paymentStatus}` : ""}
            </dd>
          </div>
        )}
      </dl>

      {/* Ordered items: name, qty × unit price, and the line total */}
      <div className="mt-4 border-t border-dashed border-slate-200 pt-3">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs font-semibold uppercase tracking-wider text-slate-400">
              <th className="pb-1.5">Item</th>
              <th className="pb-1.5 text-center">Qty</th>
              <th className="pb-1.5 text-right">Unit</th>
              <th className="pb-1.5 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item) => (
              <tr key={item.id} className="align-top">
                <td className="py-1 pr-2 text-slate-800">{item.name}</td>
                <td className="py-1 text-center text-slate-700">
                  {item.quantity}
                </td>
                <td className="py-1 text-right text-slate-700">
                  {formatInr(item.price)}
                </td>
                {/* Item total = quantity × unit price. */}
                <td className="py-1 text-right font-semibold text-slate-900">
                  {formatInr(item.price * item.quantity)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals: subtotal, tax, discount (only when present), grand total */}
      <div className="mt-3 border-t border-dashed border-slate-200 pt-3">
        <TotalRow label="Subtotal" value={formatInr(order.subtotal)} />
        <TotalRow label="Tax" value={formatInr(order.tax)} />
        {/* Discount is shown only when the order actually has one. */}
        {order.discount > 0 && (
          <TotalRow label="Discount" value={`-${formatInr(order.discount)}`} />
        )}
        {/* Grand total, emphasised. */}
        <div className="mt-2 flex items-center justify-between border-t border-slate-300 pt-2">
          <span className="text-sm font-extrabold uppercase tracking-wide text-slate-900">
            Total
          </span>
          <span className="text-lg font-extrabold text-slate-900">
            {formatInr(order.total)}
          </span>
        </div>
      </div>

      <p className="mt-4 text-center text-xs text-slate-400">
        Thank you for dining with us!
      </p>
    </div>
  );
};

export default OrderReceipt;
