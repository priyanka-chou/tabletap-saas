import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 18 — live operating-hours integration tests (isolated stack:
 * backend :3101 Brevo-disabled, database tabletap_test_audit).
 * Schedules are built relative to TODAY in Asia/Kolkata (computed via
 * Intl at runtime), so the suite is deterministic on any run date:
 *   - open (24h today): menu fields + public order accepted
 *   - closed today: menu fields + 403 RESTAURANT_CLOSED; owner AND
 *     staff manual orders still allowed; tracking unaffected
 *   - suspended restaurant: suspension gate wins over closed gate
 *   - legacy {open,close} write → normalized weekly on read
 *   - null clears to always-open; invalid tz/shape → 400
 *   - omitting operatingHours in a settings PUT preserves the schedule
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const SECRET = process.env.JWT_SECRET;

{
  const __db = (() => {
    try { return new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ""); }
    catch { return ""; }
  })();
  if (__db !== "tabletap_test_audit" || !API.includes(":3101")) {
    throw new Error(
      `Refusing unsafe test target: DATABASE_URL db="${__db}" (want tabletap_test_audit), API="${API}" (want port 3101). Aborting before any DB mutation.`,
    );
  }
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const fx = {};
const TZ = "Asia/Kolkata";
const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const SHORT_TO_KEY = { Mon: "mon", Tue: "tue", Wed: "wed", Thu: "thu", Fri: "fri", Sat: "sat", Sun: "sun" };

function todayKeyInTz(tz = TZ, instant = new Date()) {
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(instant);
  return SHORT_TO_KEY[wd];
}

function weeklyWith(todaySchedule) {
  const weekly = {};
  for (const day of DAY_KEYS) {
    weekly[day] = day === todayKeyInTz()
      ? todaySchedule
      : { open: null, close: null, closed: true };
  }
  return { timezone: TZ, weekly };
}

const OPEN_24H = { open: "00:00", close: "00:00", closed: false };
const CLOSED_TODAY = { open: null, close: null, closed: true };

async function api(method, p, { body, auth } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const res = await fetch(API + p, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

async function setHours(schedule) {
  const res = await api("PUT", "/restaurants/me/settings", {
    auth: fx.ownerToken,
    body: { settings: { taxRate: 0.18 }, operatingHours: schedule },
  });
  assert.equal(res.status, 200, res.text.slice(0, 300));
  return res.json.data.operatingHours;
}

async function publicOrder() {
  return api("POST", `/public/qr/${fx.qrToken}/orders`, {
    body: {
      items: [{ menuItemId: fx.itemId, quantity: 1 }],
      orderKey: randomBytes(16).toString("hex"),
    },
  });
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  assert.ok(SECRET, "JWT_SECRET must be set");
  const plan = await client.query("SELECT id FROM plans WHERE key = 'FREE_TRIAL'");
  assert.equal(plan.rows.length, 1);

  fx.userId = `p18user_${suffix}`;
  fx.email = `p18owner_${suffix}@test.local`;
  await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'P18 Owner',$2,$3,'OWNER', now())",
    [fx.userId, fx.email, await bcrypt.hash("ownerpass123", 10)],
  );
  fx.restId = `p18rest_${suffix}`;
  fx.slug = `p18-rest-${suffix}`;
  await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, status, "updatedAt") VALUES ($1,$2,\'P18 Rest\',$3,\'Active\', now())',
    [fx.restId, fx.userId, fx.slug],
  );
  await client.query(
    'INSERT INTO subscriptions (id, "restaurantId", "planId", status, "startsAt", "endsAt") VALUES ($1,$2,$3,\'TRIALING\', now(), $4)',
    [`p18sub_${suffix}`, fx.restId, plan.rows[0].id, new Date(Date.now() + 14 * 864e5)],
  );
  const login = await api("POST", "/auth/login", { body: { email: fx.email, password: "ownerpass123" } });
  assert.equal(login.status, 200);
  fx.ownerToken = login.json.data.token;

  fx.qrToken = `p18qr_${suffix}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", enabled, status, "updatedAt") VALUES ($1,$2,1,4,$3,true,\'Available\', now())',
    [`p18tbl_${suffix}`, fx.restId, fx.qrToken],
  );
  fx.itemId = `p18item_${suffix}`;
  await client.query(
    'INSERT INTO menu_items (id, "restaurantId", name, category, price, available, "updatedAt") VALUES ($1,$2,\'P18 Dish\',\'Main Course\',100,true, now())',
    [fx.itemId, fx.restId],
  );
  // Waiter staff member for the manual-order exemption check.
  fx.waiterId = `p18waiter_${suffix}`;
  fx.waiterEmail = `p18waiter_${suffix}@test.local`;
  await client.query(
    'INSERT INTO staff (id, "restaurantId", name, email, role, status, "passwordHash", "tokenVersion", "updatedAt") VALUES ($1,$2,\'P18 Waiter\',$3,\'Waiter\',\'Active\',$4,1, now())',
    [fx.waiterId, fx.restId, fx.waiterEmail, await bcrypt.hash("staffpass123", 10)],
  );
});

test.after(async () => {
  try {
    await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
    await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId" = $1)', [fx.restId]).catch(() => {});
    await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
    await client.query('DELETE FROM menu_items WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
    await client.query('DELETE FROM tables WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
    await client.query('DELETE FROM staff WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
    await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [fx.restId]).catch(() => {});
    await client.query('DELETE FROM restaurants WHERE id = $1', [fx.restId]).catch(() => {});
    if (fx.userId) await client.query("DELETE FROM users WHERE id = $1", [fx.userId]).catch(() => {});
  } finally {
    await client.end();
  }
});

test("open today (24h): both menu endpoints agree; public order accepted", async () => {
  await setHours(weeklyWith(OPEN_24H));

  const bySlug = await api("GET", `/public/menu/${fx.slug}`);
  assert.equal(bySlug.status, 200, bySlug.text.slice(0, 200));
  assert.equal(bySlug.json.data.restaurant.isOpenNow, true);
  assert.equal(bySlug.json.data.restaurant.operatingHours.timezone, TZ);
  assert.deepEqual(
    bySlug.json.data.restaurant.operatingHours.weekly[todayKeyInTz()],
    OPEN_24H,
  );
  assert.ok(bySlug.json.data.restaurant.closesAt, "24h day still reports a closing instant");
  assert.equal(bySlug.json.data.restaurant.nextOpeningTime, null);

  const byQr = await api("GET", `/public/qr/${fx.qrToken}/menu`);
  assert.equal(byQr.status, 200);
  assert.equal(byQr.json.data.restaurant.isOpenNow, true);
  assert.deepEqual(
    byQr.json.data.restaurant.operatingHours,
    bySlug.json.data.restaurant.operatingHours,
    "both endpoints must return the same normalized schedule",
  );

  const placed = await publicOrder();
  assert.equal(placed.status, 201, placed.text.slice(0, 200));
  fx.trackingToken = placed.json.data.trackingToken;
  assert.ok(fx.trackingToken);
});

test("closed today: menus report closed + next opening; public order 403 RESTAURANT_CLOSED", async () => {
  // Today closed; tomorrow open 24h so a next opening exists.
  const sched = weeklyWith(CLOSED_TODAY);
  const tomorrowKey = DAY_KEYS[(DAY_KEYS.indexOf(todayKeyInTz()) + 1) % 7];
  sched.weekly[tomorrowKey] = { ...OPEN_24H };
  await setHours(sched);

  const menu = await api("GET", `/public/qr/${fx.qrToken}/menu`);
  assert.equal(menu.status, 200, "menu stays visible while closed");
  assert.equal(menu.json.data.restaurant.isOpenNow, false);
  assert.equal(menu.json.data.restaurant.closesAt, null);
  const next = menu.json.data.restaurant.nextOpeningTime;
  assert.ok(next, "closed menu must name the next opening");
  const nextDate = new Date(next);
  assert.ok(nextDate.getTime() > Date.now(), "next opening is in the future");
  assert.ok(nextDate.getTime() < Date.now() + 8 * 864e5, "next opening within a week");

  const res = await publicOrder();
  assert.equal(res.status, 403);
  assert.equal(res.json?.code, "RESTAURANT_CLOSED");
  assert.match(res.json?.message ?? "", /closed/i);
});

test("while closed: owner + staff manual orders still allowed; tracking unaffected", async () => {
  const ownerOrder = await api("POST", "/orders", {
    auth: fx.ownerToken,
    body: { items: [{ name: "Manual Dish", price: 10, quantity: 1 }], orderKey: randomBytes(16).toString("hex") },
  });
  assert.equal(ownerOrder.status, 201, ownerOrder.text.slice(0, 200));

  const staffLogin = await api("POST", "/auth/staff/login", {
    body: { restaurantSlug: fx.slug, email: fx.waiterEmail, password: "staffpass123" },
  });
  assert.equal(staffLogin.status, 200);
  const staffOrder = await api("POST", "/orders", {
    auth: staffLogin.json.data.token,
    body: { items: [{ name: "Staff Dish", price: 10, quantity: 1 }], orderKey: randomBytes(16).toString("hex") },
  });
  assert.equal(staffOrder.status, 201, "staff manual orders are exempt from the hours gate");

  const tracked = await api("POST", "/public/orders/track", { body: { token: fx.trackingToken } });
  assert.equal(tracked.status, 200, "existing orders remain trackable after closing");
});

test("suspended restaurant: suspension gate takes precedence over the closed gate", async () => {
  await client.query('UPDATE restaurants SET status = \'Suspended\' WHERE id = $1', [fx.restId]);
  try {
    const res = await publicOrder();
    assert.equal(res.status, 403);
    assert.notEqual(res.json?.code, "RESTAURANT_CLOSED");
    assert.match(res.json?.message ?? "", /not currently accepting/);
  } finally {
    await client.query('UPDATE restaurants SET status = \'Active\' WHERE id = $1', [fx.restId]);
  }
});

test("legacy write converts to weekly; null clears; invalid inputs 400; omitting hours preserves schedule", async () => {
  const legacy = await setHoursLegacy();
  assert.equal(legacy.weekly.mon.open, "00:00");
  assert.equal(legacy.weekly.sun.close, "00:00");
  assert.equal((await publicOrder()).status, 201, "legacy 24h schedule is open");

  const badTz = await api("PUT", "/restaurants/me/settings", {
    auth: fx.ownerToken,
    body: { operatingHours: { timezone: "Mars/Olympus", weekly: {} } },
  });
  assert.equal(badTz.status, 400);

  const badDay = await api("PUT", "/restaurants/me/settings", {
    auth: fx.ownerToken,
    body: {
      operatingHours: {
        timezone: TZ,
        weekly: { mon: { open: "09:00", close: null, closed: false } },
      },
    },
  });
  assert.equal(badDay.status, 400);

  // Omitting operatingHours must not clear the existing schedule.
  const keep = await api("PUT", "/restaurants/me/settings", {
    auth: fx.ownerToken,
    body: { settings: { taxRate: 0.12 } },
  });
  assert.equal(keep.status, 200);
  assert.equal(keep.json.data.operatingHours.weekly.mon.open, "00:00");
  assert.equal(keep.json.data.settings.taxRate, 0.12);

  const cleared = await api("PUT", "/restaurants/me/settings", {
    auth: fx.ownerToken,
    body: { settings: { taxRate: 0.12 }, operatingHours: null },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.data.operatingHours, null);
  const menu = await api("GET", `/public/menu/${fx.slug}`);
  assert.equal(menu.json.data.restaurant.operatingHours, null);
  assert.equal(menu.json.data.restaurant.isOpenNow, true, "null schedule = always open");
  assert.equal((await publicOrder()).status, 201);
});

async function setHoursLegacy() {
  const res = await api("PUT", "/restaurants/me/settings", {
    auth: fx.ownerToken,
    body: { settings: { taxRate: 0.18 }, operatingHours: { open: "00:00", close: "00:00" } },
  });
  assert.equal(res.status, 200, res.text.slice(0, 300));
  return res.json.data.operatingHours;
}
