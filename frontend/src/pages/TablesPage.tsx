import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  Check,
  Copy,
  Download,
  Pencil,
  Plus,
  Power,
  Printer,
  QrCode,
  RefreshCw,
  Table2,
  Users,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import {
  getTables,
  createTable,
  updateTable,
  updateTableStatus,
  updateTableEnabled,
  regenerateTableQr,
  deleteTable,
  toTablesApiError,
  type Table,
  type TableStatus,
} from "../services/tablesApi";
import { getRestaurant, type Restaurant } from "../services/restaurantApi";

// ── QR helpers ────────────────────────────────────────────────────────────

/** Build the absolute customer menu URL a table's QR code points at. */
function buildQrUrl(slug: string, token: string): string {
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://localhost:5173";
  // The customer URL carries the QR token in the `table` param. It is a
  // random opaque token string — NOT the numeric table id/number — and the
  // backend resolves restaurant + table from it.
  return `${origin}/customer/menu?slug=${encodeURIComponent(slug)}&table=${encodeURIComponent(token)}`;
}

// ── Types ─────────────────────────────────────────────────────────────────

type ModalState =
  | { mode: "closed" }
  | { mode: "add" }
  | { mode: "edit"; table: Table };

type FormState = {
  number: string;
  capacity: string;
  status: TableStatus;
};

// ── Constants ─────────────────────────────────────────────────────────────

const STATUS_STYLES: Record<TableStatus, { badge: string; dot: string }> = {
  Available: {
    badge: "bg-emerald-50 text-emerald-700",
    dot: "bg-emerald-500",
  },
  Occupied: {
    badge: "bg-red-50 text-red-700",
    dot: "bg-red-500",
  },
  Reserved: {
    badge: "bg-amber-50 text-amber-700",
    dot: "bg-amber-500",
  },
};

const STATUS_ORDER: TableStatus[] = ["Available", "Occupied", "Reserved"];

// ── QR code card (per table) ──────────────────────────────────────────────

interface TableQrCardProps {
  table: Table;
  restaurant: Restaurant | null;
  onRegenerate: (table: Table) => Promise<void>;
  onToggleEnabled: (table: Table) => Promise<void>;
  onCopied: (ok: boolean) => void;
}

const TableQrCard = ({
  table,
  restaurant,
  onRegenerate,
  onToggleEnabled,
  onCopied,
}: TableQrCardProps) => {
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [regenerating, setRegenerating] = useState(false);
  const [toggling, setToggling] = useState(false);

  const url = restaurant ? buildQrUrl(restaurant.slug, table.qrToken) : "";

  // Render the QR as a data URL whenever the token (or restaurant) changes.
  useEffect(() => {
    let active = true;
    if (!url) return;
    QRCode.toDataURL(url, {
      margin: 1,
      width: 240,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((dataUrl: string) => {
        if (active) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [url]);

  // Derived: with no QR URL nothing may be shown, without writing state
  // synchronously from the effect.
  const displayQrDataUrl = url ? qrDataUrl : "";

  const downloadQr = async () => {
    if (!url) return;
    // Regenerate a high-res PNG on demand for a crisp download.
    const png = await QRCode.toDataURL(url, { margin: 2, width: 512 });
    const link = document.createElement("a");
    link.href = png;
    link.download = `tabletap-table-${table.number}-qr.png`;
    link.click();
  };

  const printQr = () => {
    if (!url) return;
    // Print the QR (with the table number label) via a hidden iframe so the
    // owner can print it to tape on the table. No new dependencies.
    const win = window.open(
      "",
      "_blank",
      "width=420,height=520,noopener,noreferrer",
    );
    if (!win) return;
    win.document.write(
      `<!doctype html><html><head><meta charset="utf-8" />` +
        `<title>Table ${table.number} — QR</title>` +
        `<style>body{font-family:system-ui,sans-serif;display:flex;flex-direction:` +
        `column;align-items:center;gap:12px;padding:24px;text-align:center}` +
        `h1{font-size:20px;margin:0}img{width:280px;height:280px}` +
        `.hint{font-size:12px;color:#64748b}</style></head>` +
        `<body><h1>Table ${table.number}</h1>` +
        `<img src="${displayQrDataUrl}" alt="QR for table ${table.number}" />` +
        `<p class="hint">Scan to order at Table ${table.number}</p>` +
        `<script>window.onload=function(){window.print();}</script>` +
        `</body></html>`,
    );
    win.document.close();
  };

  const copyToken = async () => {
    try {
      await navigator.clipboard.writeText(url);
      onCopied(true);
    } catch {
      onCopied(false);
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    try {
      await onRegenerate(table);
    } finally {
      setRegenerating(false);
    }
  };

  const handleToggle = async () => {
    setToggling(true);
    try {
      await onToggleEnabled(table);
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-orange-100 bg-orange-50/30 p-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
          <QrCode className="h-3.5 w-3.5 text-orange-500" />
          QR code
        </div>
        <button
          type="button"
          onClick={handleRegenerate}
          disabled={regenerating}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 transition hover:bg-orange-100 hover:text-orange-600 disabled:opacity-50"
          title="Generate a new QR token (old code stops working)"
        >
          <RefreshCw className={`h-3 w-3 ${regenerating ? "animate-spin" : ""}`} />
          Regenerate
        </button>
      </div>

      <div className="mt-2 flex items-center gap-3">
        <div className="grid h-28 w-28 shrink-0 place-items-center overflow-hidden rounded-lg border border-orange-100 bg-white">
          {displayQrDataUrl ? (
            <img
              src={displayQrDataUrl}
              alt={`QR code for table ${table.number}`}
              className="h-full w-full object-contain"
            />
          ) : (
            <span className="h-6 w-6 animate-pulse rounded bg-orange-100" />
          )}
        </div>

        <div className="flex flex-1 flex-col gap-1.5">
          <button
            type="button"
            onClick={downloadQr}
            disabled={!displayQrDataUrl}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-orange-100 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-orange-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> Download
          </button>
          <button
            type="button"
            onClick={printQr}
            disabled={!displayQrDataUrl}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-orange-100 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-orange-50 disabled:opacity-40"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
          <button
            type="button"
            onClick={copyToken}
            disabled={!url}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-orange-100 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-orange-50 disabled:opacity-40"
          >
            <Copy className="h-3.5 w-3.5" /> Copy link
          </button>
        </div>
      </div>

      {/* Enable / disable */}
      <div className="mt-3 flex items-center justify-between border-t border-orange-100 pt-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
          <Power
            className={`h-3.5 w-3.5 ${table.enabled ? "text-emerald-500" : "text-slate-400"}`}
          />
          {table.enabled ? "Enabled — accepts orders" : "Disabled — no new orders"}
        </div>
        <button
          type="button"
          onClick={handleToggle}
          disabled={toggling}
          role="switch"
          aria-checked={table.enabled}
          className={`relative h-5 w-9 rounded-full transition ${
            table.enabled ? "bg-emerald-500" : "bg-slate-300"
          } ${toggling ? "opacity-60" : ""}`}
          aria-label={
            table.enabled
              ? `Disable table ${table.number}`
              : `Enable table ${table.number}`
          }
        >
          <span
            className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${
              table.enabled ? "left-4.5 translate-x-[18px]" : "left-0.5"
            }`}
          />
        </button>
      </div>
    </div>
  );
};

// ── Page ──────────────────────────────────────────────────────────────────

const TablesPage = () => {
  const [tables, setTables] = useState<Table[]>([]);
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [modal, setModal] = useState<ModalState>({ mode: "closed" });
  const [form, setForm] = useState<FormState>({
    number: "",
    capacity: "",
    status: "Available",
  });
  const [copied, setCopied] = useState(false);

  const fetchTables = useCallback(() => {
    setLoading(true);
    setPageError("");
    getTables()
      .then(setTables)
      .catch((err) => setPageError(toTablesApiError(err).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    let active = true;
    getTables()
      .then((rows) => {
        if (active) setTables(rows);
      })
      .catch((err) => {
        if (active) setPageError(toTablesApiError(err).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Fetch the caller's restaurant once (for its slug, used in the QR URL).
  useEffect(() => {
    getRestaurant()
      .then(setRestaurant)
      .catch(() => {
        /* slug stays null; QR links show empty until it loads */
      });
  }, []);

  const openAdd = () => {
    setForm({ number: "", capacity: "", status: "Available" });
    setModal({ mode: "add" });
  };

  const openEdit = (table: Table) => {
    setForm({
      number: String(table.number),
      capacity: String(table.capacity),
      status: table.status,
    });
    setModal({ mode: "edit", table });
  };

  const changeStatus = async (id: string, status: TableStatus) => {
    // Optimistic update
    setTables((prev) =>
      prev.map((table) => (table.id === id ? { ...table, status } : table)),
    );
    try {
      const updated = await updateTableStatus(id, status);
      setTables((prev) =>
        prev.map((table) => (table.id === id ? updated : table)),
      );
    } catch (err) {
      setPageError(toTablesApiError(err).message);
    }
  };

  const handleToggleEnabled = async (table: Table) => {
    // Optimistic flip
    const nextEnabled = !table.enabled;
    setTables((prev) =>
      prev.map((t) => (t.id === table.id ? { ...t, enabled: nextEnabled } : t)),
    );
    try {
      const updated = await updateTableEnabled(table.id, nextEnabled);
      setTables((prev) =>
        prev.map((t) => (t.id === table.id ? updated : t)),
      );
    } catch (err) {
      setPageError(toTablesApiError(err).message);
    }
  };

  const handleRegenerateQr = async (table: Table) => {
    try {
      const updated = await regenerateTableQr(table.id);
      setTables((prev) =>
        prev.map((t) => (t.id === table.id ? updated : t)),
      );
    } catch (err) {
      setPageError(toTablesApiError(err).message);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteTable(id);
      setTables((prev) => prev.filter((table) => table.id !== id));
    } catch (err) {
      setPageError(toTablesApiError(err).message);
    }
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const number = Number(form.number);
    const capacity = Number(form.capacity);
    if (Number.isNaN(number) || Number.isNaN(capacity)) return;

    try {
      if (modal.mode === "add") {
        const created = await createTable({
          number,
          capacity,
          status: form.status,
        });
        setTables((prev) => [...prev, created]);
      } else if (modal.mode === "edit") {
        const updated = await updateTable(modal.table.id, {
          number,
          capacity,
          status: form.status,
        });
        setTables((prev) =>
          prev.map((table) => (table.id === updated.id ? updated : table)),
        );
      }
      setModal({ mode: "closed" });
    } catch (err) {
      setPageError(toTablesApiError(err).message);
    }
  };

  const handleCopied = (ok: boolean) => {
    setCopied(ok);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const inputClass =
    "w-full rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

  const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

  // A tiny toast for copy feedback (reuses the project's Toast look).
  const toast = useMemo(
    () =>
      copied ? (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2">
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 shadow-lg">
            <Check className="h-4 w-4" />
            Table link copied
          </div>
        </div>
      ) : null,
    [copied],
  );

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
            Tables
          </h1>
          <p className="mt-1 text-base text-slate-600">
            Manage your restaurant&apos;s tables, seating, and QR codes
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
        >
          <Plus className="h-4 w-4" />
          Add Table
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
            onClick={fetchTables}
            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* Status legend */}
      <div className="mt-6 flex flex-wrap items-center gap-4">
        {STATUS_ORDER.map((status) => (
          <div key={status} className="flex items-center gap-2">
            <span
              className={`h-3 w-3 rounded-full ${STATUS_STYLES[status].dot}`}
            />
            <span className="text-sm font-medium text-slate-600">
              {status}
            </span>
          </div>
        ))}
      </div>

      {/* Table grid */}
      {loading ? (
        <div className="mt-6 flex items-center justify-center rounded-2xl border border-orange-100 bg-white p-12 shadow-sm">
          <Table2 className="h-6 w-6 animate-pulse text-orange-500" />
          <span className="ml-2.5 text-sm font-semibold text-slate-500">
            Loading tables...
          </span>
        </div>
      ) : tables.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-orange-100 bg-white p-10 text-center shadow-sm">
          <Table2 className="mx-auto h-10 w-10 text-orange-200" />
          <p className="mt-3 text-sm font-semibold text-slate-500">
            No tables yet. Add your first table to get started.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tables.map((table) => (
            <article
              key={table.id}
              className={`flex flex-col rounded-2xl border bg-white p-4 shadow-sm transition hover:shadow-md ${
                table.enabled ? "border-orange-100" : "border-slate-200 opacity-70"
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Table2 className="h-5 w-5 text-orange-400" />
                  <span className="text-sm font-extrabold text-slate-900">
                    Table {table.number}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEdit(table)}
                    aria-label={`Edit table ${table.number}`}
                    className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(table.id)}
                    aria-label={`Delete table ${table.number}`}
                    className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-3 flex items-center gap-1.5 text-sm text-slate-500">
                <Users className="h-4 w-4 text-slate-400" />
                <span>{table.capacity} seats</span>
              </div>

              <div className="mt-auto pt-3">
                <div
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_STYLES[table.status].badge}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${STATUS_STYLES[table.status].dot}`}
                  />
                  {table.status}
                </div>

                {/* Status quick-change buttons */}
                <div className="mt-2.5 flex gap-1.5">
                  {STATUS_ORDER.map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => changeStatus(table.id, status)}
                      title={`Mark as ${status}`}
                      aria-label={`Mark table ${table.number} as ${status}`}
                      className={`h-2 w-6 rounded-full transition ${
                        table.status === status
                          ? STATUS_STYLES[status].dot
                          : "bg-slate-200 hover:bg-slate-300"
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* QR code panel */}
              <TableQrCard
                table={table}
                restaurant={restaurant}
                onRegenerate={handleRegenerateQr}
                onToggleEnabled={handleToggleEnabled}
                onCopied={handleCopied}
              />
            </article>
          ))}
        </div>
      )}

      {toast}

      {/* Add / Edit modal */}
      {modal.mode !== "closed" && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            modal.mode === "add" ? "Add table" : "Edit table"
          }
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={() => setModal({ mode: "closed" })}
            aria-hidden="true"
          />

          <div className="relative z-10 w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-slate-900">
                {modal.mode === "add" ? "Add Table" : "Edit Table"}
              </h2>
              <button
                type="button"
                onClick={() => setModal({ mode: "closed" })}
                aria-label="Close"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              <div>
                <label htmlFor="table-number" className={labelClass}>
                  Table number
                </label>
                <input
                  id="table-number"
                  type="number"
                  min="1"
                  required
                  value={form.number}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      number: event.target.value,
                    }))
                  }
                  placeholder="1"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="table-capacity" className={labelClass}>
                  Capacity (seats)
                </label>
                <input
                  id="table-capacity"
                  type="number"
                  min="1"
                  required
                  value={form.capacity}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      capacity: event.target.value,
                    }))
                  }
                  placeholder="4"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="table-status" className={labelClass}>
                  Status
                </label>
                <select
                  id="table-status"
                  value={form.status}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      status: event.target.value as TableStatus,
                    }))
                  }
                  className={inputClass}
                >
                  {STATUS_ORDER.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                className="w-full rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
              >
                {modal.mode === "add" ? "Add Table" : "Save Changes"}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
};

export default TablesPage;
