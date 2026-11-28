import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import { Pencil, Plus, Table2, Users, X } from "lucide-react";
import {
  getTables,
  createTable,
  updateTable,
  updateTableStatus,
  deleteTable,
  toTablesApiError,
  type Table,
  type TableStatus,
} from "../services/tablesApi";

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

// ── Page ──────────────────────────────────────────────────────────────────

const TablesPage = () => {
  const [tables, setTables] = useState<Table[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [modal, setModal] = useState<ModalState>({ mode: "closed" });
  const [form, setForm] = useState<FormState>({
    number: "",
    capacity: "",
    status: "Available",
  });

  const fetchTables = useCallback(() => {
    setLoading(true);
    setPageError("");
    getTables()
      .then(setTables)
      .catch((err) => setPageError(toTablesApiError(err).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchTables();
  }, [fetchTables]);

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

  const inputClass =
    "w-full rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

  const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
            Tables
          </h1>
          <p className="mt-1 text-base text-slate-600">
            Manage your restaurant&apos;s tables and seating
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
      <div className="mt-6 flex flex-wrap gap-4">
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
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {tables.map((table) => (
            <article
              key={table.id}
              className="flex flex-col rounded-2xl border border-orange-100 bg-white p-4 shadow-sm transition hover:shadow-md"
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
            </article>
          ))}
        </div>
      )}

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
