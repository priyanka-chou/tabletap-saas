import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * PHASE 18 — deterministic unit tests for operating hours:
 *   - null schedule = always open; legacy {open,close} normalization
 *   - strict write validation (HH:MM, IANA tz, bound pairing)
 *   - [open, close) boundaries at minute precision
 *   - overnight sessions + weekday attribution + next-day non-interruption
 *   - 24-hour days, closed weekdays
 *   - DST spring-forward / fall-back in America/New_York (2026)
 *   - next-opening / closing instants in Asia/Kolkata (no DST)
 * All instants are injected — no dependence on the run clock.
 *
 * Run: npm run build && node --test test/phase18-hours-unit.test.mjs
 */

const {
  normalizeOperatingHours,
  validateOperatingHours,
  isOpenAt,
  getTodayHours,
  getClosingTime,
  getNextOpeningTime,
  closedMessage,
  DEFAULT_TIMEZONE,
} = await import("../dist/services/operatingHours.service.js");
const { validateRestaurantSettings } = await import(
  "../dist/validations/restaurant.validation.js"
);

const ist = (isoDate, hhmm) =>
  new Date(`${isoDate}T${hhmm}:00+05:30`); // Asia/Kolkata wall time → instant
// 2026-01-05 = Monday, 01-09 Fri, 01-10 Sat, 01-11 Sun, 01-12 Mon

function weekdaySchedule(overrides = {}) {
  const openDay = { open: "09:00", close: "22:00", closed: false };
  const weekly = {
    mon: { ...openDay },
    tue: { ...openDay },
    wed: { ...openDay },
    thu: { ...openDay },
    fri: { ...openDay },
    sat: { open: null, close: null, closed: true },
    sun: { open: null, close: null, closed: true },
  };
  for (const [k, v] of Object.entries(overrides)) weekly[k] = v;
  return { timezone: "Asia/Kolkata", weekly };
}

// ── Normalization ───────────────────────────────────────────────────────────

test("null/missing schedule normalizes to null (always open)", () => {
  assert.equal(normalizeOperatingHours(null), null);
  assert.equal(normalizeOperatingHours(undefined), null);
  assert.equal(normalizeOperatingHours({ open: null, close: null }), null);
  assert.equal(isOpenAt(null, ist("2026-01-05", "03:00")), true);
});

test("legacy {open,close} normalizes to all seven days with default timezone", () => {
  const n = normalizeOperatingHours({ open: "09:00", close: "22:00" });
  assert.equal(n.timezone, DEFAULT_TIMEZONE);
  for (const day of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]) {
    assert.deepEqual(n.weekly[day], { open: "09:00", close: "22:00", closed: false });
  }
  // Stored data is never mutated by normalization.
  const legacy = { open: "09:00", close: "22:00" };
  normalizeOperatingHours(legacy);
  assert.deepEqual(legacy, { open: "09:00", close: "22:00" });
});

// ── Validation ──────────────────────────────────────────────────────────────

test("validation: invalid timezone, bad times, unpaired bounds → 400s", () => {
  assert.throws(
    () => validateOperatingHours({ timezone: "Mars/Olympus", weekly: {} }),
    /IANA/,
  );
  assert.throws(
    () =>
      validateOperatingHours({
        weekly: { mon: { open: "9am", close: "22:00", closed: false } },
      }),
    /HH:MM/,
  );
  assert.throws(
    () =>
      validateOperatingHours({
        weekly: { mon: { open: "09:00", close: null, closed: false } },
      }),
    /both be set or both be null/,
  );
  assert.throws(
    () => validateOperatingHours({ open: "09:00", close: null }),
    /both be set or both be null/,
  );
  assert.throws(() => validateOperatingHours("nope"), /object/);
});

test("validation: weekly defaults missing days to closed; legacy converts", () => {
  const out = validateOperatingHours({
    weekly: { wed: { open: "10:00", close: "20:00", closed: false } },
  });
  assert.equal(out.timezone, DEFAULT_TIMEZONE);
  assert.deepEqual(out.weekly.wed, { open: "10:00", close: "20:00", closed: false });
  assert.equal(out.weekly.mon.closed, true);

  const legacy = validateOperatingHours({ open: "08:00", close: "20:00" });
  assert.deepEqual(legacy.weekly.sun, { open: "08:00", close: "20:00", closed: false });
});

// ── Boundaries (Asia/Kolkata Mon 09:00–22:00) ───────────────────────────────

test("boundaries: [open, close) at minute precision", () => {
  const s = weekdaySchedule();
  assert.equal(isOpenAt(s, ist("2026-01-05", "08:59")), false);
  assert.equal(isOpenAt(s, ist("2026-01-05", "09:00")), true, "opening instant inclusive");
  assert.equal(isOpenAt(s, ist("2026-01-05", "21:59")), true);
  assert.equal(isOpenAt(s, ist("2026-01-05", "22:00")), false, "closing instant exclusive");
  assert.equal(isOpenAt(s, ist("2026-01-10", "12:00")), false, "Saturday closed");
});

// ── Overnight ───────────────────────────────────────────────────────────────

test("overnight: Friday session spills into Saturday; Saturday closed does not interrupt", () => {
  const s = weekdaySchedule({
    fri: { open: "18:00", close: "02:00", closed: false },
    // sat stays closed in the base fixture
  });
  assert.equal(isOpenAt(s, ist("2026-01-09", "17:59")), false);
  assert.equal(isOpenAt(s, ist("2026-01-09", "18:00")), true);
  assert.equal(isOpenAt(s, ist("2026-01-09", "23:30")), true);
  assert.equal(isOpenAt(s, ist("2026-01-10", "01:00")), true, "spill from Friday");
  assert.equal(isOpenAt(s, ist("2026-01-10", "02:00")), false, "spill close exclusive");
  assert.equal(isOpenAt(s, ist("2026-01-10", "03:00")), false);
  assert.equal(isOpenAt(s, ist("2026-01-10", "20:00")), false, "Saturday itself closed");
});

test("overnight attribution: Sunday session covers Monday early hours only", () => {
  const s = weekdaySchedule({
    sun: { open: "18:00", close: "02:00", closed: false },
    mon: { open: null, close: null, closed: true },
  });
  assert.equal(isOpenAt(s, ist("2026-01-12", "01:00")), true, "Monday 01:00 via Sunday spill");
  assert.equal(isOpenAt(s, ist("2026-01-12", "12:00")), false, "Monday closed, no own session");
});

// ── 24-hour ─────────────────────────────────────────────────────────────────

test("24-hour day (open == close) is open all day and does not spill", () => {
  const s = weekdaySchedule({
    wed: { open: "00:00", close: "00:00", closed: false },
    thu: { open: null, close: null, closed: true },
  });
  assert.equal(isOpenAt(s, ist("2026-01-07", "00:00")), true);
  assert.equal(isOpenAt(s, ist("2026-01-07", "15:00")), true);
  assert.equal(isOpenAt(s, ist("2026-01-07", "23:59")), true);
  assert.equal(isOpenAt(s, ist("2026-01-08", "00:30")), false, "no spill from a 24h day");
});

// ── DST (America/New_York 2026) ─────────────────────────────────────────────

test("DST spring-forward: Sunday hours eval in EDT wall time", () => {
  // 2026-03-08: clocks jump 02:00 EST → 03:00 EDT.
  const s = validateOperatingHours({
    timezone: "America/New_York",
    weekly: { sun: { open: "09:00", close: "17:00", closed: false } },
  });
  assert.equal(isOpenAt(s, new Date("2026-03-08T12:00:00Z")), false, "08:00 EDT");
  assert.equal(isOpenAt(s, new Date("2026-03-08T13:00:00Z")), true, "09:00 EDT (inclusive)");
  assert.equal(isOpenAt(s, new Date("2026-03-08T21:00:00Z")), false, "17:00 EDT (exclusive)");
});

test("DST fall-back: overnight session spans the repeated hour", () => {
  // 2026-11-01: clocks fall back 02:00 EDT → 01:00 EST (01:xx repeats).
  const s = validateOperatingHours({
    timezone: "America/New_York",
    weekly: { sat: { open: "18:00", close: "02:00", closed: false } },
  });
  assert.equal(isOpenAt(s, new Date("2026-11-01T05:30:00Z")), true, "01:30 EDT (first)")
  assert.equal(isOpenAt(s, new Date("2026-11-01T06:30:00Z")), true, "01:30 EST (second)");
  assert.equal(isOpenAt(s, new Date("2026-11-01T07:30:00Z")), false, "02:30 EST after close");
});

// ── Next opening / closing instants ─────────────────────────────────────────

test("next opening: same-day, weekend skip, and null cases", () => {
  const s = weekdaySchedule();
  // Monday 07:00 → today 09:00 IST = 03:30Z
  assert.equal(
    getNextOpeningTime(s, ist("2026-01-05", "07:00"))?.toISOString(),
    "2026-01-05T03:30:00.000Z",
  );
  // Saturday noon (closed weekend) → Monday 09:00 IST
  assert.equal(
    getNextOpeningTime(s, ist("2026-01-10", "12:00"))?.toISOString(),
    "2026-01-12T03:30:00.000Z",
  );
  // Open now → null; always-open → null
  assert.equal(getNextOpeningTime(s, ist("2026-01-05", "12:00")), null);
  assert.equal(getNextOpeningTime(null, ist("2026-01-05", "12:00")), null);
});

test("closing time: same-day, overnight, and 24h closes", () => {
  const s = weekdaySchedule({
    fri: { open: "18:00", close: "02:00", closed: false },
    wed: { open: "00:00", close: "00:00", closed: false },
  });
  // Monday 10:00 IST → closes 22:00 IST = 16:30Z
  assert.equal(
    getClosingTime(s, ist("2026-01-05", "10:00"))?.toISOString(),
    "2026-01-05T16:30:00.000Z",
  );
  // Friday 23:00 IST (overnight) → Saturday 02:00 IST = Friday 20:30Z
  assert.equal(
    getClosingTime(s, ist("2026-01-09", "23:00"))?.toISOString(),
    "2026-01-09T20:30:00.000Z",
  );
  // Saturday 01:00 IST (spill) → same Saturday 02:00 IST instant
  assert.equal(
    getClosingTime(s, ist("2026-01-10", "01:00"))?.toISOString(),
    "2026-01-09T20:30:00.000Z",
  );
  // Wednesday 24h → Thursday 00:00 IST = Wednesday 18:30Z
  assert.equal(
    getClosingTime(s, ist("2026-01-07", "15:00"))?.toISOString(),
    "2026-01-07T18:30:00.000Z",
  );
  // Closed → null
  assert.equal(getClosingTime(s, ist("2026-01-10", "12:00")), null);
});

test("getTodayHours returns the local weekday entry; null schedule → null", () => {
  const s = weekdaySchedule();
  assert.deepEqual(getTodayHours(s, ist("2026-01-10", "12:00")), {
    open: null,
    close: null,
    closed: true,
  });
  assert.equal(getTodayHours(null, ist("2026-01-10", "12:00")), null);
});

test("closedMessage names today's hours and the next opening", () => {
  const s = weekdaySchedule();
  const msg = closedMessage(s, ist("2026-01-10", "12:00")); // Saturday
  assert.match(msg, /closed/);
  assert.match(msg, /Mon/);
  assert.match(msg, /09:00/);
});

// ── Settings validator integration (partial updates) ────────────────────────

test("settings validator: omitted keeps undefined, null clears, legacy converts", () => {
  const omitted = validateRestaurantSettings({ settings: { taxRate: 0.1 } });
  assert.equal(omitted.operatingHours, undefined);

  const cleared = validateRestaurantSettings({ operatingHours: null });
  assert.equal(cleared.operatingHours, null);

  const legacy = validateRestaurantSettings({
    operatingHours: { open: "09:00", close: "22:00" },
  });
  assert.equal(legacy.operatingHours.weekly.mon.open, "09:00");
  assert.equal(legacy.operatingHours.timezone, DEFAULT_TIMEZONE);

  // Idempotent double-validation (route + controller both run it).
  const twice = validateRestaurantSettings({
    operatingHours: legacy.operatingHours,
  });
  assert.deepEqual(twice.operatingHours, legacy.operatingHours);

  assert.throws(
    () =>
      validateRestaurantSettings({
        operatingHours: { timezone: "Not/AZone", weekly: {} },
      }),
    /IANA/,
  );
});
