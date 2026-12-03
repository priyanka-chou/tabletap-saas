import { ValidationError } from "../middlewares/error.middleware.js";

/**
 * Validation for the Reports module.
 *
 * The reports endpoint accepts an optional date range. The frontend sends
 * `from` and `to` as ISO 8601 date strings (YYYY-MM-DD). When omitted, the
 * backend defaults to "today" (from = start of today, to = end of today).
 *
 * The validator coerces and normalises both bounds to UTC-instant strings
 * the service can hand straight to Prisma.
 */

export type ReportRange = "Today" | "7 Days" | "30 Days" | "Custom";

export interface ReportsQuery {
  from: Date;
  to: Date;
}

const REPORT_RANGES: ReportRange[] = ["Today", "7 Days", "30 Days", "Custom"];

function parseIsoDate(raw: unknown, field: string): Date | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new ValidationError(`${field} must be an ISO date string (YYYY-MM-DD)`);
  }
  const value = new Date(raw);
  if (Number.isNaN(value.getTime())) {
    throw new ValidationError(`${field} is not a valid date`);
  }
  return value;
}

/**
 * Validate the query string of GET /reports.
 *
 * Accepts either:
 *   - `range=Today|7 Days|30 Days` (preset) — the backend computes the bounds.
 *   - `from=<iso>&to=<iso>` (custom) — both required, from <= to.
 *   - neither → defaults to Today.
 *
 * The range param, if present, must be one of REPORT_RANGES. "Custom"
 * requires both from and to to be provided.
 *
 * Day boundaries are computed in the server's *local* wall clock (not UTC)
 * so they agree with `Order.placedAt` (stamped with `new Date()` — the
 * server's local instant). On a deployment in a non-UTC timezone (e.g. an
 * IST host at 00:30 local) a UTC-based "start of today" would disagree with
 * the order's own day, silently mis-bucketing a just-placed order into
 * yesterday. This keeps the reports' daily / weekly / monthly groupings
 * consistent with the dashboard's "today" numbers.
 */
export function validateReportsQuery(query: unknown): ReportsQuery {
  if (query === null || typeof query !== "object") {
    throw new ValidationError("Query must be a JSON object");
  }
  const raw = query as Record<string, unknown>;

  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const endOfToday = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000 - 1);

  const range = raw.range;
  if (range !== undefined) {
    if (typeof range !== "string" || !(REPORT_RANGES as readonly string[]).includes(range)) {
      throw new ValidationError("range must be one of: " + REPORT_RANGES.join(", "));
    }
  }

  // Custom / explicit bounds.
  const fromRaw = parseIsoDate(raw.from, "from");
  const toRaw = parseIsoDate(raw.to, "to");

  if (range === "Custom") {
    if (!fromRaw || !toRaw) {
      throw new ValidationError("range=Custom requires both from and to query params");
    }
    if (fromRaw.getTime() > toRaw.getTime()) {
      throw new ValidationError("from must be on or before to");
    }
    return { from: fromRaw, to: toRaw };
  }

  // Preset ranges — compute bounds relative to "now".
  if (range === "Today") {
    return { from: startOfToday, to: endOfToday };
  }
  if (range === "7 Days") {
    const from = new Date(startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { from, to: endOfToday };
  }
  if (range === "30 Days") {
    const from = new Date(startOfToday.getTime() - 29 * 24 * 60 * 60 * 1000);
    return { from, to: endOfToday };
  }

  // No range param → default to Today.
  return { from: startOfToday, to: endOfToday };
}
