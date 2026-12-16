import { ValidationError } from "../middlewares/error.middleware.js";

/**
 * Operating-hours domain logic (Phase 18).
 *
 * Canonical stored shape (JSON column `restaurants.operatingHours`):
 *
 *   {
 *     timezone: "Asia/Kolkata",
 *     weekly: {
 *       mon: { open: "09:00", close: "22:00", closed: false },
 *       ...
 *       sun: { open: null, close: null, closed: true }
 *     }
 *   }
 *
 * Backward compatibility: the legacy shape `{ open, close }` (a single
 * daily pair, no weekly/timezone) normalizes to the same hours every
 * day with the default timezone. A null/missing schedule means
 * "always open" — the behaviour every existing restaurant has today.
 *
 * Boundary rules (exactly as approved):
 *  - Opening instant is INCLUSIVE, closing instant EXCLUSIVE: [open, close).
 *  - `close < open` is an overnight session (e.g. 18:00–02:00) belonging
 *    to its STARTING weekday; the next day's own schedule never cuts it
 *    short — early-morning openness is decided by yesterday's session.
 *  - `open == close` (both set) means 24-hour operation that weekday.
 *  - A closed weekday cannot start a session (an overnight spill from
 *    the previous day is unaffected).
 *  - All comparisons are restaurant-local WALL-CLOCK times obtained via
 *    Intl parts in the restaurant's IANA timezone — never server-local
 *    time — which makes DST spring-forward/fall-back handling correct
 *    by construction (nonexistent/ambiguous wall times simply never /
 *    twice match the comparison window).
 *
 * This module is pure (no DB access): `normalizeOperatingHours` never
 * mutates stored data, and every evaluator takes an injectable instant.
 */

export type WeekdayKey =
  | "mon"
  | "tue"
  | "wed"
  | "thu"
  | "fri"
  | "sat"
  | "sun";

export const WEEKDAY_KEYS: WeekdayKey[] = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
];

export interface DaySchedule {
  open: string | null;
  close: string | null;
  closed: boolean;
}

export interface NormalizedOperatingHours {
  timezone: string;
  weekly: Record<WeekdayKey, DaySchedule>;
}

export const DEFAULT_TIMEZONE = "Asia/Kolkata";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidIanaTimezone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.trim() === "") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseTimeToMinutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

function isTimeString(value: unknown): value is string {
  return typeof value === "string" && TIME_RE.test(value);
}

const CLOSED_DAY: DaySchedule = { open: null, close: null, closed: true };

/**
 * Lenient read-side normalization of any stored value (legacy or new
 * shape) into the canonical form. Returns null for "always open"
 * (null/missing/unusable stored data). Never throws, never mutates input.
 */
export function normalizeOperatingHours(
  raw: unknown,
): NormalizedOperatingHours | null {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;

  // New shape: { timezone?, weekly }
  if (obj.weekly !== undefined && obj.weekly !== null && typeof obj.weekly === "object") {
    const weeklyRaw = obj.weekly as Record<string, unknown>;
    const timezone = isValidIanaTimezone(obj.timezone)
      ? (obj.timezone as string)
      : DEFAULT_TIMEZONE;
    const weekly = {} as Record<WeekdayKey, DaySchedule>;
    for (const day of WEEKDAY_KEYS) {
      const entry = weeklyRaw[day];
      if (entry === null || entry === undefined || typeof entry !== "object") {
        weekly[day] = { ...CLOSED_DAY };
        continue;
      }
      const e = entry as Record<string, unknown>;
      const closed = e.closed === true;
      const open = isTimeString(e.open) ? e.open : null;
      const close = isTimeString(e.close) ? e.close : null;
      weekly[day] =
        closed || open === null || close === null
          ? { ...CLOSED_DAY }
          : { open, close, closed: false };
    }
    return { timezone, weekly };
  }

  // Legacy shape: { open, close } — same hours every day. Both null
  // (the old "clear" representation) means always open.
  const legacyOpen = isTimeString(obj.open) ? obj.open : null;
  const legacyClose = isTimeString(obj.close) ? obj.close : null;
  if (legacyOpen === null && legacyClose === null) {
    return null;
  }
  if (legacyOpen === null || legacyClose === null) {
    // Half-configured legacy data cannot define a window; treat the
    // schedule as unset rather than guessing (always open, as before).
    return null;
  }
  const day: DaySchedule = { open: legacyOpen, close: legacyClose, closed: false };
  return {
    timezone: DEFAULT_TIMEZONE,
    weekly: {
      mon: { ...day },
      tue: { ...day },
      wed: { ...day },
      thu: { ...day },
      fri: { ...day },
      sat: { ...day },
      sun: { ...day },
    },
  };
}

/**
 * Strict write-side validation of an operatingHours payload. Accepts the
 * new weekly shape AND the legacy {open, close} shape (normalized to
 * weekly). Throws ValidationError (400) on any malformed input.
 */
export function validateOperatingHours(raw: unknown): NormalizedOperatingHours {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ValidationError(
      "operatingHours must be an object with a weekly schedule (or null to clear)",
    );
  }
  const obj = raw as Record<string, unknown>;

  // Legacy { open, close } (no weekly key): convert to all-days.
  if (obj.weekly === undefined && ("open" in obj || "close" in obj)) {
    return validateLegacyDay(obj.open, obj.close);
  }

  let timezone = DEFAULT_TIMEZONE;
  if (obj.timezone !== undefined) {
    if (!isValidIanaTimezone(obj.timezone)) {
      throw new ValidationError("operatingHours.timezone must be a valid IANA timezone");
    }
    timezone = obj.timezone;
  }

  const weeklyRaw = obj.weekly;
  if (weeklyRaw === undefined || weeklyRaw === null || typeof weeklyRaw !== "object" || Array.isArray(weeklyRaw)) {
    throw new ValidationError("operatingHours.weekly must be an object keyed by weekday (mon..sun)");
  }
  const weekly = {} as Record<WeekdayKey, DaySchedule>;
  for (const day of WEEKDAY_KEYS) {
    const entry = (weeklyRaw as Record<string, unknown>)[day];
    if (entry === undefined) {
      weekly[day] = { ...CLOSED_DAY };
      continue;
    }
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new ValidationError(`operatingHours.weekly.${day} must be an object`);
    }
    weekly[day] = validateDay(entry as Record<string, unknown>, day);
  }
  return { timezone, weekly };
}

function validateLegacyDay(openRaw: unknown, closeRaw: unknown): NormalizedOperatingHours {
  const open = parseBound(openRaw, "operatingHours.open");
  const close = parseBound(closeRaw, "operatingHours.close");
  if ((open === null) !== (close === null)) {
    throw new ValidationError(
      "operatingHours open and close must both be set or both be null",
    );
  }
  if (open === null && close === null) {
    // {open:null, close:null} was the old clear representation; as a
    // validated write it means every day closed — but the settings
    // validator intercepts a top-level null for "clear schedule"
    // (always open). An explicit legacy all-null pair arriving here is
    // therefore treated as all-days-closed only via the weekly shape;
    // keep the historical meaning instead: caller handles null objects,
    // so this branch is unreachable in practice. Default to closed days
    // to avoid silently opening a restaurant the owner meant to close.
    const weekly = {} as Record<WeekdayKey, DaySchedule>;
    for (const day of WEEKDAY_KEYS) weekly[day] = { ...CLOSED_DAY };
    return { timezone: DEFAULT_TIMEZONE, weekly };
  }
  const day: DaySchedule = { open, close, closed: false };
  const weekly = {} as Record<WeekdayKey, DaySchedule>;
  for (const key of WEEKDAY_KEYS) weekly[key] = { ...day };
  return { timezone: DEFAULT_TIMEZONE, weekly };
}

function parseBound(raw: unknown, field: string): string | null {
  if (raw === undefined || raw === null) return null;
  if (!isTimeString(raw)) {
    throw new ValidationError(`${field} must be an HH:MM time string (24h)`);
  }
  return raw;
}

function validateDay(
  entry: Record<string, unknown>,
  day: WeekdayKey,
): DaySchedule {
  const prefix = `operatingHours.weekly.${day}`;
  if (entry.closed !== undefined && typeof entry.closed !== "boolean") {
    throw new ValidationError(`${prefix}.closed must be a boolean`);
  }
  const open = parseBound(entry.open, `${prefix}.open`);
  const close = parseBound(entry.close, `${prefix}.close`);
  if (entry.closed === true) {
    return { open: null, close: null, closed: true };
  }
  if ((open === null) !== (close === null)) {
    throw new ValidationError(
      `${prefix} open and close must both be set or both be null`,
    );
  }
  if (open === null && close === null) {
    return { ...CLOSED_DAY };
  }
  return { open, close, closed: false };
}

// ─── Local wall-clock evaluation ─────────────────────────────────────────────

const WEEKDAY_BY_SHORT: Record<string, WeekdayKey> = {
  Mon: "mon",
  Tue: "tue",
  Wed: "wed",
  Thu: "thu",
  Fri: "fri",
  Sat: "sat",
  Sun: "sun",
};

interface LocalParts {
  weekday: WeekdayKey;
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number;
  second: number;
  minutesSinceMidnight: number;
}

function localPartsAt(timezone: string, instant: Date): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0; // h23 midnight edge in some environments
  const minute = Number(get("minute"));
  return {
    weekday: WEEKDAY_BY_SHORT[get("weekday")] ?? "mon",
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour,
    minute,
    second: Number(get("second")),
    minutesSinceMidnight: hour * 60 + minute,
  };
}

function previousWeekday(day: WeekdayKey): WeekdayKey {
  const idx = WEEKDAY_KEYS.indexOf(day);
  return WEEKDAY_KEYS[(idx + 6) % 7];
}

function nextWeekday(day: WeekdayKey): WeekdayKey {
  const idx = WEEKDAY_KEYS.indexOf(day);
  return WEEKDAY_KEYS[(idx + 1) % 7];
}

/** True when `day` defines a session (not closed, both bounds set). */
function hasSession(day: DaySchedule): boolean {
  return !day.closed && day.open !== null && day.close !== null;
}

/**
 * Whether the restaurant is open at `instant` under `schedule`.
 * Null schedule → always open. See module header for boundary rules.
 */
export function isOpenAt(
  schedule: NormalizedOperatingHours | null,
  instant: Date = new Date(),
): boolean {
  if (!schedule) return true;
  const local = localPartsAt(schedule.timezone, instant);
  const now = local.minutesSinceMidnight;

  const today = schedule.weekly[local.weekday];
  if (hasSession(today)) {
    const open = parseTimeToMinutes(today.open as string);
    const close = parseTimeToMinutes(today.close as string);
    if (open === close) return true; // 24-hour day
    if (close > open) {
      if (now >= open && now < close) return true;
    } else if (now >= open) {
      return true; // overnight session starting today, not yet past midnight
    }
  }

  // Yesterday's overnight spill into today's early hours. Yesterday's
  // session belongs to yesterday even if today is closed/24h/etc.
  const yesterday = schedule.weekly[previousWeekday(local.weekday)];
  if (hasSession(yesterday)) {
    const yOpen = parseTimeToMinutes(yesterday.open as string);
    const yClose = parseTimeToMinutes(yesterday.close as string);
    if (yClose < yOpen && now < yClose) return true;
  }
  return false;
}

/** Today's schedule entry (restaurant-local), or null when always-open. */
export function getTodayHours(
  schedule: NormalizedOperatingHours | null,
  instant: Date = new Date(),
): DaySchedule | null {
  if (!schedule) return null;
  const local = localPartsAt(schedule.timezone, instant);
  return schedule.weekly[local.weekday];
}

/**
 * Convert a restaurant-local wall time on a given local date to a UTC
 * instant (iterative offset convergence; DST gaps resolve to the first
 * iteration result after the gap — wall-clock comparisons elsewhere
 * remain authoritative for open/closed decisions).
 */
function zonedWallTimeToUtc(
  timezone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let utc = targetAsUtc;
  for (let i = 0; i < 3; i++) {
    const parts = localPartsAt(timezone, new Date(utc));
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const diff = targetAsUtc - asUtc;
    if (diff === 0) break;
    utc += diff;
  }
  return new Date(utc);
}

/**
 * The instant the current session closes, or null when not open / always
 * open with no schedule to close against. For a 24-hour day the close is
 * the next local midnight.
 */
export function getClosingTime(
  schedule: NormalizedOperatingHours | null,
  instant: Date = new Date(),
): Date | null {
  if (!schedule || !isOpenAt(schedule, instant)) return null;
  const local = localPartsAt(schedule.timezone, instant);
  const today = schedule.weekly[local.weekday];
  const now = local.minutesSinceMidnight;

  if (hasSession(today)) {
    const open = parseTimeToMinutes(today.open as string);
    const close = parseTimeToMinutes(today.close as string);
    if (open === close) {
      // 24-hour day: closes at next local midnight (Date.UTC in the
      // helper normalizes day overflow into the next month).
      return zonedWallTimeToUtc(schedule.timezone, local.year, local.month, local.day + 1, 0, 0);
    }
    if (close > open && now >= open && now < close) {
      return zonedWallTimeToUtc(schedule.timezone, local.year, local.month, local.day, close / 60 | 0, close % 60);
    }
    if (close < open && now >= open) {
      // Overnight starting today: closes tomorrow at close time. Day
      // overflow is handled by Date.UTC normalization inside the helper
      // via the day+1 argument rolling into the next month there.
      return zonedWallTimeToUtc(schedule.timezone, local.year, local.month, local.day + 1, close / 60 | 0, close % 60);
    }
  }
  // Must be yesterday's overnight spill.
  const yesterday = schedule.weekly[previousWeekday(local.weekday)];
  if (hasSession(yesterday)) {
    const close = parseTimeToMinutes(yesterday.close as string);
    return zonedWallTimeToUtc(schedule.timezone, local.year, local.month, local.day, close / 60 | 0, close % 60);
  }
  return null;
}

/**
 * The next instant at which the restaurant transitions closed → open,
 * or null when currently open / always open / no opening within 8 days
 * (e.g. every day closed).
 */
export function getNextOpeningTime(
  schedule: NormalizedOperatingHours | null,
  instant: Date = new Date(),
): Date | null {
  if (!schedule || isOpenAt(schedule, instant)) return null;
  const local = localPartsAt(schedule.timezone, instant);
  const now = local.minutesSinceMidnight;

  // Walk today + the next 7 days looking for the first session start.
  let weekday = local.weekday;
  let dayOffset = 0;
  for (let i = 0; i < 8; i++) {
    const day = schedule.weekly[weekday];
    if (hasSession(day)) {
      const open = parseTimeToMinutes(day.open as string);
      const close = parseTimeToMinutes(day.close as string);
      if (open === close) {
        // 24-hour day starts at local midnight.
        const candidate = zonedWallTimeToUtc(
          schedule.timezone, local.year, local.month, local.day + dayOffset, 0, 0,
        );
        if (candidate.getTime() > instant.getTime()) return candidate;
      } else if (dayOffset === 0 && now < open) {
        return zonedWallTimeToUtc(
          schedule.timezone, local.year, local.month, local.day, open / 60 | 0, open % 60,
        );
      } else if (dayOffset > 0) {
        return zonedWallTimeToUtc(
          schedule.timezone, local.year, local.month, local.day + dayOffset, open / 60 | 0, open % 60,
        );
      }
    }
    weekday = nextWeekday(weekday);
    dayOffset += 1;
  }
  return null;
}

/** Customer-facing explanation used by the public order gate (Phase 18). */
export function closedMessage(
  schedule: NormalizedOperatingHours | null,
  instant: Date = new Date(),
): string {
  if (!schedule) return "This restaurant is currently closed.";
  const next = getNextOpeningTime(schedule, instant);
  const local = localPartsAt(schedule.timezone, instant);
  const today = schedule.weekly[local.weekday];
  const timeFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: schedule.timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  if (next) {
    const label = timeFmt.format(next).replace(/(\d{2}):(\d{2})$/, "$1:$2");
    const base = hasSession(today)
      ? `This restaurant is currently closed. Today's hours are ${today.open}–${today.close}.`
      : "This restaurant is currently closed.";
    return `${base} It opens next at ${label}.`;
  }
  return hasSession(today)
    ? `This restaurant is currently closed. Today's hours are ${today.open}–${today.close}.`
    : "This restaurant is currently closed.";
}
