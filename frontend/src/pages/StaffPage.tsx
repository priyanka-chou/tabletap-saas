import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import {
  Loader2,
  Pencil,
  Power,
  Plus,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";
import {
  getStaff,
  createStaff,
  updateStaff,
  toggleStaffStatus,
  toStaffApiError,
  type StaffMember,
  type StaffRole,
  type StaffStatus,
} from "../services/staffApi";

// ── Types ────────────────────────────────────────────────────────────────

type ModalState =
  | { mode: "closed" }
  | { mode: "add" }
  | { mode: "edit"; member: StaffMember };

type FormState = {
  name: string;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  phone: string;
};

// ── Constants ─────────────────────────────────────────────────────────────

const ROLES: StaffRole[] = [
  "Manager",
  "Waiter",
  "Kitchen Staff",
  "Cashier",
];

const ROLE_STYLES: Record<StaffRole, string> = {
  Manager: "bg-purple-50 text-purple-700",
  Waiter: "bg-sky-50 text-sky-700",
  "Kitchen Staff": "bg-amber-50 text-amber-700",
  Cashier: "bg-emerald-50 text-emerald-700",
};

// ── Page ──────────────────────────────────────────────────────────────────

const StaffPage = () => {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [modal, setModal] = useState<ModalState>({ mode: "closed" });
  const [form, setForm] = useState<FormState>({
    name: "",
    email: "",
    role: "Waiter",
    status: "Active",
    phone: "",
  });

  const fetchStaff = useCallback(() => {
    setLoading(true);
    setPageError("");
    getStaff()
      .then(setStaff)
      .catch((err) => setPageError(toStaffApiError(err).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchStaff();
  }, [fetchStaff]);

  const openAdd = () => {
    setForm({ name: "", email: "", role: "Waiter", status: "Active", phone: "" });
    setModal({ mode: "add" });
  };

  const openEdit = (member: StaffMember) => {
    setForm({
      name: member.name,
      email: member.email,
      role: member.role,
      status: member.status,
      phone: member.phone ?? "",
    });
    setModal({ mode: "edit", member });
  };

  const handleToggleStatus = async (member: StaffMember) => {
    const next: StaffStatus =
      member.status === "Active" ? "Inactive" : "Active";
    // Optimistic update
    setStaff((prev) =>
      prev.map((m) => (m.id === member.id ? { ...m, status: next } : m)),
    );
    try {
      const updated = await toggleStaffStatus(member.id, next);
      setStaff((prev) =>
        prev.map((m) => (m.id === member.id ? updated : m)),
      );
    } catch (err) {
      setPageError(toStaffApiError(err).message);
    }
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const payload = {
      name: form.name.trim(),
      email: form.email.trim(),
      role: form.role,
      status: form.status,
      phone: form.phone.trim() || undefined,
    };

    try {
      if (modal.mode === "add") {
        const created = await createStaff(payload);
        setStaff((prev) => [created, ...prev]);
      } else if (modal.mode === "edit") {
        const updated = await updateStaff(modal.member.id, payload);
        setStaff((prev) =>
          prev.map((m) => (m.id === updated.id ? updated : m)),
        );
      }
      setModal({ mode: "closed" });
    } catch (err) {
      setPageError(toStaffApiError(err).message);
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
            Staff
          </h1>
          <p className="mt-1 text-base text-slate-600">
            Manage your restaurant&apos;s team
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
        >
          <UserPlus className="h-4 w-4" />
          Add Staff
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
            onClick={fetchStaff}
            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* Staff table */}
      <div className="mt-6 overflow-x-auto rounded-2xl border border-orange-100 bg-white shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center p-10">
            <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
          </div>
        ) : staff.length === 0 ? (
          <div className="p-10 text-center">
            <UserRound className="mx-auto h-10 w-10 text-orange-200" />
            <p className="mt-3 text-sm font-semibold text-slate-500">
              No staff members yet. Add your first team member.
            </p>
          </div>
        ) : (
          <table className="w-full min-w-[500px] text-left">
            <thead>
              <tr className="border-b border-orange-50 bg-orange-50/40">
                <th className="px-4 py-3 text-xs font-bold uppercase tracking-widest text-slate-500">
                  Name
                </th>
                <th className="px-4 py-3 text-xs font-bold uppercase tracking-widest text-slate-500">
                  Email
                </th>
                <th className="px-4 py-3 text-xs font-bold uppercase tracking-widest text-slate-500">
                  Role
                </th>
                <th className="px-4 py-3 text-xs font-bold uppercase tracking-widest text-slate-500">
                  Status
                </th>
                <th className="px-4 py-3 text-right text-xs font-bold uppercase tracking-widest text-slate-500">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-orange-50">
              {staff.map((member) => (
                <tr key={member.id} className="transition hover:bg-orange-50/30">
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-orange-100 text-sm font-bold text-orange-700">
                        {member.name.charAt(0)}
                      </span>
                      <span className="text-sm font-semibold text-slate-900">
                        {member.name}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-sm text-slate-500">
                    {member.email}
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${ROLE_STYLES[member.role]}`}
                    >
                      {member.role}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        member.status === "Active"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          member.status === "Active"
                            ? "bg-emerald-500"
                            : "bg-slate-400"
                        }`}
                      />
                      {member.status}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(member)}
                        aria-label={`Edit ${member.name}`}
                        className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(member)}
                        aria-label={
                          member.status === "Active"
                            ? `Deactivate ${member.name}`
                            : `Activate ${member.name}`
                        }
                        className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                          member.status === "Active"
                            ? "text-emerald-500 hover:bg-emerald-50"
                            : "text-slate-400 hover:bg-slate-50"
                        }`}
                      >
                        <Power className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Add / Edit modal */}
      {modal.mode !== "closed" && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            modal.mode === "add"
              ? "Add staff member"
              : "Edit staff member"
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
                {modal.mode === "add" ? "Add Staff" : "Edit Staff"}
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
                <label htmlFor="staff-name" className={labelClass}>
                  Full name
                </label>
                <input
                  id="staff-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                  placeholder="e.g. Aarav Sharma"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="staff-email" className={labelClass}>
                  Email
                </label>
                <input
                  id="staff-email"
                  type="email"
                  required
                  value={form.email}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, email: event.target.value }))
                  }
                  placeholder="staff@tabletap.com"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="staff-phone" className={labelClass}>
                  Phone (optional)
                </label>
                <input
                  id="staff-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, phone: event.target.value }))
                  }
                  placeholder="+91 98765 43210"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="staff-role" className={labelClass}>
                  Role
                </label>
                <select
                  id="staff-role"
                  value={form.role}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      role: event.target.value as StaffRole,
                    }))
                  }
                  className={inputClass}
                >
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="staff-status" className={labelClass}>
                  Status
                </label>
                <select
                  id="staff-status"
                  value={form.status}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      status: event.target.value as StaffStatus,
                    }))
                  }
                  className={inputClass}
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>

              <button
                type="submit"
                className="w-full rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
              >
                {modal.mode === "add" ? "Add Staff" : "Save Changes"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Unused icon kept for future use */}
      <span className="hidden">
        <Plus className="h-0 w-0" />
        <UserRound className="h-0 w-0" />
      </span>
    </>
  );
};

export default StaffPage;
