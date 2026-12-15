import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  KeyRound,
  Loader2,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import {
  createStaff,
  deleteStaff,
  getStaff,
  setStaffPassword,
  setStaffStatus,
  toStaffApiError,
  type StaffMember,
  type StaffRole,
} from "../services/staffApi";

const ROLES: StaffRole[] = ["Manager", "Waiter", "Kitchen Staff", "Cashier"];

const inputClass =
  "w-full rounded-xl border border-orange-100 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

const labelClass = "block text-sm font-semibold text-slate-700";

/**
 * Staff management (Phase 17) — OWNER ONLY. The route is role-gated in
 * App.tsx and every endpoint is enforced server-side; this page is the
 * owner UI for listing/creating/editing staff, toggling activation, and
 * setting/resetting passwords (which revokes that member's sessions).
 */
export default function StaffPage() {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    role: "Waiter" as StaffRole,
    password: "",
  });
  const [creating, setCreating] = useState(false);
  const [passwordDrafts, setPasswordDrafts] = useState<Record<string, string>>(
    {},
  );

  const load = useCallback(async () => {
    try {
      setStaff(await getStaff());
      setError("");
    } catch (err) {
      setError(toStaffApiError(err).message);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getStaff()
      .then((rows) => {
        if (active) setStaff(rows);
      })
      .catch((err: unknown) => {
        if (active) setError(toStaffApiError(err).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setError("");
    try {
      await createStaff({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim() || undefined,
        role: form.role,
        password: form.password || undefined,
      });
      setForm({ name: "", email: "", phone: "", role: "Waiter", password: "" });
      await load();
    } catch (err) {
      setError(toStaffApiError(err).message);
    } finally {
      setCreating(false);
    }
  };

  const handleToggleStatus = async (member: StaffMember) => {
    setBusyId(member.id);
    setError("");
    try {
      await setStaffStatus(
        member.id,
        member.status === "Active" ? "Inactive" : "Active",
      );
      await load();
    } catch (err) {
      setError(toStaffApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleSetPassword = async (member: StaffMember) => {
    const password = passwordDrafts[member.id] ?? "";
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setBusyId(member.id);
    setError("");
    try {
      await setStaffPassword(member.id, password);
      setPasswordDrafts((prev) => ({ ...prev, [member.id]: "" }));
      await load();
    } catch (err) {
      setError(toStaffApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (member: StaffMember) => {
    if (!window.confirm(`Delete staff member ${member.name}?`)) return;
    setBusyId(member.id);
    setError("");
    try {
      await deleteStaff(member.id);
      await load();
    } catch (err) {
      setError(toStaffApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <h1 className="text-2xl font-bold text-slate-800">
        <span className="flex items-center gap-2">
          <Users className="h-6 w-6" /> Staff
        </span>
      </h1>
      <p className="mt-1 text-slate-600">
        Manage who can sign in to your restaurant and what they can do.
        Deactivating a member or resetting their password signs them out
        everywhere immediately.
      </p>

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="mt-6 grid grid-cols-1 gap-4 rounded-2xl border border-orange-100 bg-white p-5 shadow-sm sm:grid-cols-2"
      >
        <div>
          <label htmlFor="staff-name" className={labelClass}>Name</label>
          <input
            id="staff-name"
            className={inputClass}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
            placeholder="Full name"
          />
        </div>
        <div>
          <label htmlFor="staff-email" className={labelClass}>Email</label>
          <input
            id="staff-email"
            type="email"
            className={inputClass}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            required
            placeholder="staff@restaurant.com"
          />
        </div>
        <div>
          <label htmlFor="staff-phone" className={labelClass}>Phone (optional)</label>
          <input
            id="staff-phone"
            className={inputClass}
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder="Optional"
          />
        </div>
        <div>
          <label htmlFor="staff-role" className={labelClass}>Role</label>
          <select
            id="staff-role"
            className={inputClass}
            value={form.role}
            onChange={(e) =>
              setForm({ ...form, role: e.target.value as StaffRole })
            }
          >
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="staff-password" className={labelClass}>
            Initial password (optional — leave blank for directory-only)
          </label>
          <input
            id="staff-password"
            type="password"
            className={inputClass}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            placeholder="At least 8 characters"
            minLength={form.password ? 8 : undefined}
          />
        </div>
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-600 disabled:opacity-60"
          >
            {creating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            Add staff member
          </button>
        </div>
      </form>

      <div className="mt-6 space-y-3">
        {staff.length === 0 && (
          <p className="rounded-xl border border-dashed border-orange-200 bg-white p-6 text-center text-sm text-slate-500">
            No staff members yet. Add your first team member above.
          </p>
        )}
        {staff.map((member) => (
          <div
            key={member.id}
            className="flex flex-col gap-3 rounded-2xl border border-orange-100 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="font-semibold text-slate-800">
                {member.name}
                <span
                  className={`ml-2 rounded-full px-2 py-0.5 text-xs font-bold ${
                    member.status === "Active"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {member.status}
                </span>
              </p>
              <p className="truncate text-sm text-slate-500">
                {member.email} · {member.role}
                {member.phone ? ` · ${member.phone}` : ""}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="password"
                  aria-label={`New password for ${member.name}`}
                  placeholder="New password (min. 8 chars)"
                  className="w-56 rounded-lg border border-orange-100 px-2 py-1.5 text-sm outline-none focus:border-orange-400"
                  value={passwordDrafts[member.id] ?? ""}
                  onChange={(e) =>
                    setPasswordDrafts({
                      ...passwordDrafts,
                      [member.id]: e.target.value,
                    })
                  }
                />
                <button
                  type="button"
                  disabled={busyId === member.id}
                  onClick={() => void handleSetPassword(member)}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-slate-700 disabled:opacity-60"
                >
                  <KeyRound className="h-3.5 w-3.5" /> Set password
                </button>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={busyId === member.id}
                onClick={() => void handleToggleStatus(member)}
                className="rounded-lg border border-orange-200 px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-orange-50 disabled:opacity-60"
              >
                {member.status === "Active" ? "Deactivate" : "Activate"}
              </button>
              <button
                type="button"
                disabled={busyId === member.id}
                onClick={() => void handleDelete(member)}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-600 transition hover:bg-red-50 disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
