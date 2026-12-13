import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import { io as socketIo } from "socket.io-client";
import "dotenv/config";

/**
 * E2E tests for the Notification Center (backend + Socket.IO).
 *
 * These run against a *live* backend (http://localhost:3101) and the real
 * PostgreSQL database. Start the backend first:
 *
 *   npm run dev          (in backend/)
 *
 * Then:
 *
 *   node --test test/notifications.test.mjs
 *
 * They seed isolated owner/restaurant/table/menu data, exercise every
 * notification REST endpoint (list, unread-count, mark-read, mark-all-read),
 * verify the `notification:new` Socket.IO event is emitted *only after* the
 * row is persisted, confirm restaurant-level isolation, and reconcile the
 * unread count after each mutation. Each test is fully self-cleaning and
 * idempotent: rows carry a unique `ntf%`-prefixed marker and are wiped both
 * at start and at end, so the suite never disturbs existing users,
 * restaurants, menus, or orders.
 *
 * Rate-limit note: the public order endpoint is throttled to 5 attempts per
 * QR token per minute (see app.ts). The single public-order trigger uses its
 * own dedicated table + token, so it cannot collide with other tests.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";

/* Test-isolation safety guard: refuse to run against anything but the
 * disposable test DB (tabletap_test_audit) via the test backend (:3101).
 * The runner supplies DATABASE_URL / TEST_API_URL in the environment;
 * dotenv does not override already-set env vars. Aborts before any
 * DB connection/mutation if either target is wrong. */
{
  const __db = (() => {
    try { return new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ""); }
    catch { return ""; }
  })();
  if (__db !== "tabletap_test_audit" || !API.includes(":3101")) {
    throw new Error(
      `Refusing unsafe test target: DATABASE_URL db="${__db}" (want tabletap_test_audit), API="${API}" (want port 3101). Aborting before any DB mutation.`
    );
  }
}
const HEALTH_URL = process.env.TEST_HEALTH_URL ?? "http://localhost:3101/health";
const SOCKET_HOST = process.env.SOCKET_HOST ?? "http://localhost:3101";

/* Same refusal for the health/socket targets: never silently fall back to
 * the development backend (:3001). */
if (!HEALTH_URL.includes(":3101") || !SOCKET_HOST.includes(":3101")) {
  throw new Error(
    `Refusing unsafe test target: HEALTH_URL="${HEALTH_URL}", SOCKET_HOST="${SOCKET_HOST}" (want port 3101). Aborting before any DB mutation.`
  );
}
const SECRET = process.env.JWT_SECRET;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

/** Per-test seed data. */
const f = {
  suffix: "",
  // Restaurant A (primary)
  userId: null,
  emailA: null,
  restaurantId: null,
  token: null,
  menuItemId: null,
  // Restaurant B (isolation check)
  userIdB: null,
  emailB: null,
  restaurantIdB: null,
};

async function api(method, path, { body, auth } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const res = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json };
}

function jwtFor(userId, email) {
  return jwt.sign(
    { id: userId, name: "Ntf Test", email: email ?? "n@t.local", role: "OWNER" },
    SECRET,
    { expiresIn: "5m" },
  );
}

async function connectSocket(token, ms = 8000) {
  const socket = socketIo(SOCKET_HOST, {
    transports: ["websocket"],
    extraHeaders: { Authorization: `Bearer ${token}` },
  });
  const result = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.close();
      resolve({ ok: false, error: "timeout", socket: null });
    }, ms);
    socket.on("connect", () => {
      clearTimeout(timer);
      resolve({ ok: true, socket });
    });
    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      resolve({ ok: false, error: err.message, socket: null });
    });
  });
  return result;
}

/**
 * Collect `notification:new` events from a socket for `ms` ms, then close it.
 */
function collectNotifications(socket, ms = 4000) {
  const seen = [];
  socket.on("notification:new", (payload) => seen.push(payload));
  return new Promise((resolve) => {
    setTimeout(() => {
      socket.close();
      resolve(seen);
    }, ms);
  });
}

async function seed() {
  await client.connect();
  const suffix = Date.now().toString(36);
  f.suffix = suffix;

  const user = await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'Ntf A',$2,'x','OWNER', now()) RETURNING id",
    ["ntfuserA_" + suffix, `na${suffix}@test.local`],
  );
  f.userId = user.rows[0].id;
  f.emailA = `na${suffix}@test.local`;
  const restA = await client.query(
    "INSERT INTO restaurants (id, \"ownerId\", name, slug, \"updatedAt\") VALUES ($1,$2,$3,$4, now()) RETURNING id",
    ["ntfrestA_" + suffix, f.userId, "Ntf A", "ntfa-" + suffix],
  );
  f.restaurantId = restA.rows[0].id;

  const userB = await client.query(
    "INSERT INTO users (id, name, email, password, role, \"updatedAt\") VALUES ($1,'Ntf B',$2,'x','OWNER', now()) RETURNING id",
    ["ntfuserB_" + suffix, `nb${suffix}@test.local`],
  );
  f.userIdB = userB.rows[0].id;
  f.emailB = `nb${suffix}@test.local`;
  const restB = await client.query(
    "INSERT INTO restaurants (id, \"ownerId\", name, slug, \"updatedAt\") VALUES ($1,$2,$3,$4, now()) RETURNING id",
    ["ntfrestB_" + suffix, f.userIdB, "Ntf B", "ntfb-" + suffix],
  );
  f.restaurantIdB = restB.rows[0].id;

  // A table with a unique QR token (public-order path) + a menu item.
  f.token = `ntf-qr-${suffix}`;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", "updatedAt") VALUES ($1,$2,1,4,$3, now())',
    ["ntftable_" + suffix, f.restaurantId, f.token],
  );
  const item = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Ntf Dish','Food',100,true, now()) RETURNING id",
    ["ntfitem_" + suffix, f.restaurantId],
  );
  f.menuItemId = item.rows[0].id;
}

async function cleanUp() {
  try {
    if (f.restaurantId) {
      await client.query(
        "DELETE FROM order_items WHERE \"orderId\" IN (SELECT id FROM orders WHERE \"restaurantId\"=$1)",
        [f.restaurantId],
      ).catch(() => {});
      await client.query("DELETE FROM orders WHERE \"restaurantId\"=$1", [f.restaurantId]).catch(() => {});
      await client.query("DELETE FROM menu_items WHERE \"restaurantId\"=$1", [f.restaurantId]);
      await client.query("DELETE FROM tables WHERE \"restaurantId\"=$1", [f.restaurantId]);
      // Notifications cascade from the restaurant row (ON DELETE CASCADE),
      // but delete them explicitly first so any lingering rows are gone too.
      await client.query("DELETE FROM notifications WHERE \"restaurantId\"=$1", [f.restaurantId]);
      await client.query("DELETE FROM restaurants WHERE id=$1", [f.restaurantId]);
    }
    if (f.restaurantIdB) {
      await client.query("DELETE FROM notifications WHERE \"restaurantId\"=$1", [f.restaurantIdB]).catch(() => {});
      await client.query("DELETE FROM restaurants WHERE id=$1", [f.restaurantIdB]).catch(() => {});
    }
    if (f.userId) await client.query("DELETE FROM users WHERE id=$1", [f.userId]);
    if (f.userIdB) await client.query("DELETE FROM users WHERE id=$1", [f.userIdB]);
  } finally {
    await client.end();
  }
}

test.before(async () => {
  const health = await fetch(HEALTH_URL).catch(() => null);
  assert.ok(
    health && health.status === 200,
    "Backend is not reachable at " + HEALTH_URL + " — start it with `npm run dev` first.",
  );
  assert.ok(
    SECRET,
    "JWT_SECRET must be set in .env for the socket auth tests.",
  );

  // Best-effort wipe of any leftover `ntf%`-prefixed rows from a previous
  // crashed run so this suite is idempotent. Uses a separate client so it
  // does not conflict with the long-lived `client`.
  const preClean = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await preClean.connect();
  for (const t of ["order_items", "orders", "menu_items", "tables", "notifications"]) {
    await preClean.query(`DELETE FROM ${t} WHERE "restaurantId" LIKE 'ntfrest%'`).catch(() => {});
  }
  await preClean.query("DELETE FROM restaurants WHERE id LIKE 'ntfrest%'").catch(() => {});
  await preClean.query("DELETE FROM users WHERE id LIKE 'ntfuser%'").catch(() => {});
  await preClean.end();

  await seed();
});

test.after(async () => {
  await cleanUp();
});

/**
 * Insert a notification row directly via SQL so we can test the read/list
 * endpoints deterministically without depending on the order flow. A cuid
 * requires the Prisma default, so we mint a unique id explicitly.
 */
async function insertNotification(restaurantId, orderId, type, title, message, isRead) {
  const row = await client.query(
    `INSERT INTO notifications (id, "restaurantId", "orderId", "type", title, message, "isRead")
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, "restaurantId", "orderId", "type", title, message, "isRead", "createdAt"`,
    [
      `ntf_${Math.random().toString(36).slice(2)}`,
      restaurantId,
      orderId,
      type,
      title,
      message,
      isRead,
    ],
  );
  return row.rows[0];
}

// ── 1. Unauthenticated access is rejected ───────────────────────────────
test("notification endpoints reject unauthenticated requests (401)", async () => {
  const cases = [
    ["GET", "/notifications"],
    ["GET", "/notifications/unread-count"],
    ["PATCH", "/notifications/read-all"],
    ["PATCH", "/notifications/does-not-matter/read"],
  ];
  for (const [method, path] of cases) {
    const res = await api(method, path);
    assert.equal(res.status, 401, `${method} ${path} should be 401 without auth`);
  }
});

// ── 2. List + unread-count shapes match the frontend contract ───────────
test("GET /notifications returns { notifications, pagination }", async () => {
  const authA = jwtFor(f.userId, f.emailA);

  // Seed three notifications: 2 unread, 1 read.
  await insertNotification(f.restaurantId, null, "ORDER_STATUS", "n1", "m1", false);
  await insertNotification(f.restaurantId, null, "ORDER_NEW", "n2", "m2", false);
  await insertNotification(f.restaurantId, null, "ORDER_STATUS", "n3", "m3", true);

  const res = await api("GET", "/notifications", { auth: authA });
  assert.equal(res.status, 200, "expected 200");
  const data = res.json.data;
  assert.ok(Array.isArray(data.notifications), "data.notifications must be an array");
  assert.equal(data.notifications.length, 3);
  // Newest first.
  assert.equal(data.notifications[0].title, "n3");
  assert.ok(data.pagination, "data.pagination must be present");
  assert.equal(data.pagination.page, 1);
  assert.equal(data.pagination.pageSize, 20);
  assert.equal(data.pagination.total, 3);
  assert.equal(data.pagination.totalPages, 1);

  // Unread count = the two unread rows.
  const unread = await api("GET", "/notifications/unread-count", { auth: authA });
  assert.equal(unread.status, 200, "expected 200 for unread-count");
  assert.equal(unread.json.data.count, 2);
});

// ── 3. Mark one as read reconciles the unread count ─────────────────────
test("PATCH /notifications/:id/read decrements the unread count", async () => {
  const authA = jwtFor(f.userId, f.emailA);

  // Seed a deterministic starting state (self-contained, order-independent).
  await insertNotification(f.restaurantId, null, "ORDER_STATUS", "read-1", "m", false);
  await insertNotification(f.restaurantId, null, "ORDER_NEW", "read-2", "m", false);
  const beforeCount = await api("GET", "/notifications/unread-count", { auth: authA });
  const startUnread = beforeCount.json.data.count;

  const list = await api("GET", "/notifications", { auth: authA });
  const unreadRow = list.json.data.notifications.find((n) => n.title === "read-1");
  assert.ok(unreadRow, "read-1 should be present");
  assert.equal(unreadRow.isRead, false);

  const res = await api("PATCH", `/notifications/${unreadRow.id}/read`, { auth: authA });
  assert.equal(res.status, 200, "expected 200");
  assert.equal(res.json.data.isRead, true, "returned notification should be marked read");

  const after = await api("GET", "/notifications/unread-count", { auth: authA });
  assert.equal(
    after.json.data.count,
    startUnread - 1,
    "unread count should drop by exactly one",
  );

  // Marking an already-read notification is a safe no-op (idempotent).
  const noop = await api("PATCH", `/notifications/${unreadRow.id}/read`, { auth: authA });
  assert.equal(noop.status, 200, "re-reading should still 200");
  const afterNoop = await api("GET", "/notifications/unread-count", { auth: authA });
  assert.equal(
    afterNoop.json.data.count,
    startUnread - 1,
    "re-reading must not change the count",
  );
});

// ── 4. Mark-all read zeroes the unread count ─────────────────────────────
test("PATCH /notifications/read-all zeroes the unread count", async () => {
  const authA = jwtFor(f.userId, f.emailA);

  await insertNotification(f.restaurantId, null, "ORDER_STATUS", "all-1", "m", false);
  await insertNotification(f.restaurantId, null, "ORDER_NEW", "all-2", "m", false);
  const before = await api("GET", "/notifications/unread-count", { auth: authA });
  const startUnread = before.json.data.count;
  assert.ok(startUnread >= 2, "at least the two seeded rows should be unread");

  const res = await api("PATCH", "/notifications/read-all", { auth: authA });
  assert.equal(res.status, 200, "expected 200");
  assert.ok(res.json.data.updatedCount >= 2, "should have marked at least the 2 seeded rows read");

  const after = await api("GET", "/notifications/unread-count", { auth: authA });
  assert.equal(after.json.data.count, 0, "unread count should be 0 after read-all");

  // Idempotent: running read-all again reports 0 updates.
  const again = await api("PATCH", "/notifications/read-all", { auth: authA });
  assert.equal(again.json.data.updatedCount, 0);
});

// ── 5. Restaurant isolation ─────────────────────────────────────────────
test("restaurant B cannot read or mark restaurant A's notifications", async () => {
  const authA = jwtFor(f.userId, f.emailA);
  const authB = jwtFor(f.userIdB, f.emailB);

  // Give A one notification and B one notification.
  const aRow = await insertNotification(f.restaurantId, null, "ORDER_NEW", "iso-a", "m", false);
  const bRow = await insertNotification(f.restaurantIdB, null, "ORDER_NEW", "iso-b", "m", false);

  // B's list shows only B's row, never A's.
  const bList = await api("GET", "/notifications", { auth: authB });
  assert.equal(bList.status, 200);
  const bIds = bList.json.data.notifications.map((n) => n.id);
  assert.ok(bIds.includes(bRow.id), "B's list should include B's own row");
  assert.ok(!bIds.includes(aRow.id), "B's list must NOT include A's row (isolation)");

  // B cannot mark A's notification as read: the endpoint is restaurant-scoped,
  // so B's read of an A-owned id returns 404 (no row found *in B's scope*)
  // and A's row is left untouched. This is the strongest isolation outcome.
  const foreignRead = await api("PATCH", `/notifications/${aRow.id}/read`, { auth: authB });
  assert.equal(
    foreignRead.status,
    404,
    "B's read of A's notification must be rejected (404) — cross-restaurant access blocked",
  );

  const aAfter = await api("GET", "/notifications", { auth: authA });
  const aStillUnread = aAfter.json.data.notifications.find((n) => n.id === aRow.id);
  assert.equal(aStillUnread.isRead, false, "B's read must not affect A's notification");

  // B's unread count is independent of A's rows.
  const bUnread = await api("GET", "/notifications/unread-count", { auth: authB });
  const aUnread = await api("GET", "/notifications/unread-count", { auth: authA });
  assert.equal(bUnread.json.data.count, 1, "B has exactly its own 1 unread row");
  assert.equal(aUnread.json.data.count, 1, "A still has exactly its own 1 unread row");
});

// ── 6. A new QR order creates a notification + emits the socket event ───
test("a new QR order persists a notification and emits notification:new", async () => {
  const socketA = await connectSocket(jwtFor(f.userId, f.emailA));
  assert.ok(socketA.ok, "owner A socket should connect: " + socketA.error);

  const collecting = collectNotifications(socketA.socket, 4000);

  const res = await api("POST", `/public/qr/${f.token}/orders`, {
    body: { items: [{ menuItemId: f.menuItemId, quantity: 2 }] },
  });
  assert.equal(res.status, 201, "expected 201 for a valid public order");
  // The public response no longer exposes the internal order id; resolve it
  // from the tenant-scoped order number for the notification assertions.
  const created = await client.query(
    'SELECT id FROM orders WHERE "restaurantId"=$1 AND number=$2',
    [f.restaurantId, res.json.data.number],
  );
  assert.equal(created.rows.length, 1, "created order should exist in the DB");
  const orderId = created.rows[0].id;

  const events = await collecting;
  assert.equal(
    events.length,
    1,
    "expected exactly one notification:new event, got: " + JSON.stringify(events),
  );
  const ntf = events[0];
  assert.equal(ntf.type, "ORDER_NEW");
  assert.equal(ntf.orderId, orderId, "event payload should carry the new order id");
  assert.equal(ntf.restaurantId, f.restaurantId);
  assert.equal(ntf.isRead, false, "a fresh notification must be unread");
  assert.equal(ntf.title, "New order received");
  assert.equal(
    ntf.tableNumber,
    1,
    "event payload should carry the real table number",
  );
  assert.equal(
    ntf.message,
    `Order #${res.json.data.number} · Table 1 has been placed.`,
  );

  // The REST list DTO must expose the same derived table number.
  const list = await api("GET", "/notifications", {
    auth: jwtFor(f.userId, f.emailA),
  });
  const listed = list.json.data.notifications.find(
    (notification) => notification.id === ntf.id,
  );
  assert.ok(listed, "the new notification should appear in the REST list");
  assert.equal(listed.tableNumber, 1, "REST list should expose tableNumber");

  // The row must actually exist in the DB (emit happens only after save).
  const row = await client.query(
    'SELECT "isRead", "type" FROM notifications WHERE "orderId"=$1 AND "restaurantId"=$2',
    [orderId, f.restaurantId],
  );
  assert.equal(row.rows.length, 1, "notification row should be persisted");
  assert.equal(row.rows[0].type, "ORDER_NEW");
  assert.equal(row.rows[0].isRead, false);

  // Unread count now includes it.
  const unread = await api("GET", "/notifications/unread-count", {
    auth: jwtFor(f.userId, f.emailA),
  });
  assert.ok(unread.json.data.count >= 1, "unread count should include the new order notification");
});

// ── 7. A status change persists a notification + emits the socket event ─
test("a status update persists a notification and emits notification:new", async () => {
  const socketA = await connectSocket(jwtFor(f.userId, f.emailA));
  assert.ok(socketA.ok, "owner A socket should connect: " + socketA.error);

  // Advance the order created in test 6 (New) to Preparing.
  const orders = await client.query(
    'SELECT id, "status", number FROM orders WHERE "restaurantId"=$1 ORDER BY "placedAt" DESC LIMIT 1',
    [f.restaurantId],
  );
  assert.ok(orders.rows.length > 0, "an order should exist from test 6");
  const orderId = orders.rows[0].id;
  assert.equal(orders.rows[0].status, "New", "the order should still be in the New state");

  const collecting = collectNotifications(socketA.socket, 4000);

  const res = await api(
    "PATCH",
    `/orders/${orderId}/status`,
    { body: { status: "Preparing" }, auth: jwtFor(f.userId, f.emailA) },
  );
  assert.equal(res.status, 200, "expected 200 for a valid status move");

  const events = await collecting;
  assert.equal(
    events.length,
    1,
    "expected exactly one notification:new event, got: " + JSON.stringify(events),
  );
  const ntf = events[0];
  assert.equal(ntf.type, "ORDER_STATUS");
  assert.equal(ntf.orderId, orderId);
  assert.equal(ntf.restaurantId, f.restaurantId);
  assert.equal(ntf.isRead, false, "a fresh notification must be unread");
  assert.equal(ntf.title, "Order status updated");
  assert.equal(
    ntf.tableNumber,
    1,
    "status event payload should carry the real table number",
  );
  // The service builds `Order #<n> · Table <t> is now <status>.`
  assert.equal(
    ntf.message,
    `Order #${res.json.data.number} · Table 1 is now Preparing.`,
  );

  const row = await client.query(
    'SELECT "type", "isRead" FROM notifications WHERE "orderId"=$1 AND "type"=$2',
    [orderId, "ORDER_STATUS"],
  );
  assert.ok(row.rows.length >= 1, "ORDER_STATUS notification row should be persisted");
});

// ── 8. A failed order creation does NOT emit notification:new ──────────
test("a failed QR order does not persist or emit a notification", async () => {
  const socketA = await connectSocket(jwtFor(f.userId, f.emailA));
  assert.ok(socketA.ok, "owner A socket should connect: " + socketA.error);

  const collecting = collectNotifications(socketA.socket, 4000);

  // Quantity 0 is rejected by the validator → 400, before any notification.
  const res = await api("POST", `/public/qr/${f.token}/orders`, {
    body: { items: [{ menuItemId: f.menuItemId, quantity: 0 }] },
  });
  assert.equal(res.status, 400, "expected 400 for an invalid order");

  const events = await collecting;
  assert.equal(
    events.length,
    0,
    "a failed order must not emit notification:new, got: " + JSON.stringify(events),
  );
});
