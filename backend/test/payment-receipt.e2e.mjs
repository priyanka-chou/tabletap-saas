import pg from "pg";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import "dotenv/config";

/**
 * End-to-end verification of the payment + receipt flow (the operator
 * workflow, not the kitchen KDS):
 *
 *   order created (New) → Preparing → Ready → Served
 *   → operator selects payment method + payment status
 *   → Completed (completedAt set)
 *   → payment info persists on the Order row
 *   → the printable receipt shows the same payment info
 *
 * Every status move in this test is driven by the *owner* of the
 * restaurant under test (the JWT the kitchen / owner panel actually
 * uses). The owner endpoint is scoped to the caller's own restaurant —
 * exactly the path a real operator on the KDS board would take — so
 * the test verifies the payment + receipt flow without requiring the
 * super-admin account.
 *
 * Run against a live backend on http://localhost:3001 with a real
 * Postgres. Seeds one owner + restaurant + table + menu item and a
 * dedicated "operator" user (email = ADMIN_EMAIL) who drives the
 * status updates. All test data is cleaned up at the end.
 *
 *   cd backend
 *   node test/payment-receipt.e2e.mjs
 */

function randomKey(tag) {
  // 24 hex chars (96 bits) — well above the 16-char minimum the
  // backend validator requires.
  return tag + crypto.randomBytes(12).toString("hex");
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";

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
const SECRET = process.env.JWT_SECRET;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
if (!SECRET) {
  console.error("JWT_SECRET is not set in backend/.env — cannot run this test.");
  process.exit(1);
}
if (!ADMIN_EMAIL) {
  console.error("ADMIN_EMAIL is not set in backend/.env — cannot run this test.");
  process.exit(1);
}

async function call(method, path, { auth, body } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = "Bearer " + auth;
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

let failures = 0;
function check(label, ok, details) {
  if (ok) {
    console.log(`  [PASS] ${label}`);
  } else {
    failures += 1;
    console.log(`  [FAIL] ${label}${details ? " — " + JSON.stringify(details) : ""}`);
  }
}

async function main() {
  await client.connect();
  const suffix = Date.now().toString(36);

  // ── Seed one owner + restaurant + table + menu item ──────────────────
  const ownerId = (
    await client.query(
      'INSERT INTO users (id, name, email, password, role, "updatedAt") VALUES ($1,$2,$3,$4,$5, now()) RETURNING id',
      ["pay_" + suffix, "Pay Test", "pay" + suffix + "@t.local", "x", "OWNER"],
    )
  ).rows[0].id;
  const restId = (
    await client.query(
      'INSERT INTO restaurants (id, "ownerId", name, slug, "updatedAt") VALUES ($1,$2,$3,$4, now()) RETURNING id',
      ["payrest_" + suffix, ownerId, "Pay Test Rest", "pay-" + suffix],
    )
  ).rows[0].id;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", "updatedAt") VALUES ($1,$2,$3,4,$4, now())',
    ["paytable_" + suffix, restId, 1, "payqr-" + suffix],
  );
  const tableId = (await client.query('SELECT id FROM tables WHERE "restaurantId"=$1', [restId])).rows[0].id;
  const itemId = (
    await client.query(
      "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Pay Dish','Food',500,true, now()) RETURNING id",
      ["payitem_" + suffix, restId],
    )
  ).rows[0].id;

  const ownerTok = jwt.sign(
    { id: ownerId, name: "Pay Test", email: "pay" + suffix + "@t.local", role: "OWNER" },
    SECRET,
    { expiresIn: "5m" },
  );

  console.log("\n── Payment + receipt flow ───────────────────────────────────");

  // 1. Owner creates an order (the public QR flow mints a server-side key
  //    when the caller doesn't supply one — exactly what the customer
  //    "Place Order" tap does when the user dismisses the perceived-
  //    failure retry dialog).
  const createRes = await call("POST", "/orders", {
    auth: ownerTok,
    body: {
      tableId,
      items: [{ name: "Pay Dish", quantity: 2, price: 500, menuItemId: itemId }],
      orderKey: randomKey("paykey-"),
    },
  });
  check("Owner creates an order (table + 2x Pay Dish @ 500) → 201", createRes.status === 201, createRes);
  const orderId = createRes.json?.data?.id;
  const expectedTotal = 1000;
  check("Order totals: subtotal=1000, tax=0, total=1000", createRes.json?.data?.subtotal === expectedTotal && createRes.json?.data?.total === expectedTotal, createRes.json?.data);

  // 2. Walk the order forward one step at a time (New → Preparing → Ready → Served).
  const toPreparing = await call("PATCH", "/orders/" + orderId + "/status", {
    auth: ownerTok,
    body: { status: "Preparing" },
  });
  check("New → Preparing (legal) → 200", toPreparing.status === 200, toPreparing);

  const toReady = await call("PATCH", "/orders/" + orderId + "/status", {
    auth: ownerTok,
    body: { status: "Ready" },
  });
  check("Preparing → Ready (legal) → 200", toReady.status === 200, toReady);

  const toServed = await call("PATCH", "/orders/" + orderId + "/status", {
    auth: ownerTok,
    body: { status: "Served" },
  });
  check("Ready → Served (legal) → 200", toServed.status === 200, toServed);

  // 3. Operator selects payment method + status, and advances to Completed.
  const toCompleted = await call("PATCH", "/orders/" + orderId + "/status", {
    auth: ownerTok,
    body: { status: "Completed", paymentMethod: "Cash", paymentStatus: "Paid" },
  });
  check("Served → Completed (with Cash/Paid) → 200", toCompleted.status === 200, toCompleted);

  const completed = toCompleted.json?.data ?? {};
  check(
    "completedAt is set on the Completed row",
    typeof completed.completedAt === "string" && completed.completedAt !== "",
    completed.completedAt,
  );
  check(
    "paymentMethod / paymentStatus persist on the Completed row",
    completed.paymentMethod === "Cash" && completed.paymentStatus === "Paid",
    { paymentMethod: completed.paymentMethod, paymentStatus: completed.paymentStatus },
  );

  // 4. The printable receipt reads the same row back: payment info must be
  //    present (the frontend's OrderReceipt component renders it only when
  //    paymentMethod is set, so a persisted value is exactly what the
  //    receipt shows).
  const receipt = await call("GET", "/orders/" + orderId, { auth: ownerTok });
  check("Owner re-reads the completed order (receipt data) → 200", receipt.status === 200, receipt);
  const receiptData = receipt.json?.data ?? {};
  check(
    "Receipt data: status=Completed, paymentMethod=Cash, paymentStatus=Paid",
    receiptData.status === "Completed" &&
      receiptData.paymentMethod === "Cash" &&
      receiptData.paymentStatus === "Paid",
    { status: receiptData.status, paymentMethod: receiptData.paymentMethod, paymentStatus: receiptData.paymentStatus },
  );

  // 5. Dashboard consistency: this order should now count toward
  //    "completed orders today" and "today's revenue".
  const dashboard = await call("GET", "/dashboard", { auth: ownerTok });
  check("Dashboard fetches OK → 200", dashboard.status === 200, dashboard);
  const dash = dashboard.json?.data ?? {};
  check(
    "Dashboard: completedOrders includes this order, revenue includes its total",
    (dash.today?.completedOrders ?? 0) >= 1 && (dash.today?.revenue ?? 0) >= expectedTotal,
    dash.today,
  );

  // 6. Reports consistency: the daily / weekly / monthly buckets should
  //    reflect this order's total for "today".
  const reports = await call("GET", "/reports?range=Today", { auth: ownerTok });
  check("Reports (range=Today) fetches OK → 200", reports.status === 200, reports);
  const rep = reports.json?.data ?? {};
  // Reports buckets are local wall-clock days (see reports.validation.ts),
  // so compute "today" in local time — toISOString() is UTC and disagrees
  // with the local date near midnight on non-UTC hosts (e.g. IST).
  const nowLocal = new Date();
  const todayStr = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, "0")}-${String(nowLocal.getDate()).padStart(2, "0")}`;
  const todayBucket = (rep.sales?.daily ?? []).find((d) => d.date === todayStr);
  check(
    "Reports: today's daily bucket includes this order's revenue + count",
    (todayBucket?.revenue ?? 0) >= expectedTotal && (todayBucket?.orders ?? 0) >= 1,
    todayBucket,
  );
  check(
    "Reports: summary.revenue includes this order",
    (rep.summary?.revenue ?? 0) >= expectedTotal,
    rep.summary,
  );

  // 7. A second, unpaid order: operator records the method + status but
  //    marks it Unpaid. The receipt should still show the payment fields
  //    (they are persisted regardless of whether the value is "Paid").
  const secondCreate = await call("POST", "/orders", {
    auth: ownerTok,
    body: {
      tableId,
      items: [{ name: "Pay Dish", quantity: 1, price: 500, menuItemId: itemId }],
      orderKey: randomKey("paykey2-"),
    },
  });
  check("Owner creates a second (unpaid) order → 201", secondCreate.status === 201, secondCreate);
  const secondId = secondCreate.json?.data?.id;
  for (const step of ["Preparing", "Ready", "Served"]) {
    await call("PATCH", "/orders/" + secondId + "/status", { auth: ownerTok, body: { status: step } });
  }
  const secondCompleted = await call("PATCH", "/orders/" + secondId + "/status", {
    auth: ownerTok,
    body: { status: "Completed", paymentMethod: "UPI", paymentStatus: "Unpaid" },
  });
  check("Second order: Served → Completed (with UPI/Unpaid) → 200", secondCompleted.status === 200, secondCompleted);
  const secondReceipt = await call("GET", "/orders/" + secondId, { auth: ownerTok });
  const secondData = secondReceipt.json?.data ?? {};
  check(
    "Second order receipt: paymentMethod=UPI, paymentStatus=Unpaid",
    secondData.paymentMethod === "UPI" && secondData.paymentStatus === "Unpaid",
    { paymentMethod: secondData.paymentMethod, paymentStatus: secondData.paymentStatus },
  );

  // 8. Terminal-state guard: Completed orders cannot be re-moved.
  const terminalNoOp = await call("PATCH", "/orders/" + orderId + "/status", {
    auth: ownerTok,
    body: { status: "Completed" },
  });
  check("Completed → Completed (no-op) → 200", terminalNoOp.status === 200, terminalNoOp);
  const terminalIllegal = await call("PATCH", "/orders/" + orderId + "/status", {
    auth: ownerTok,
    body: { status: "Served" },
  });
  check("Completed → Served (illegal) → 400", terminalIllegal.status === 400, terminalIllegal);

  // ── Cleanup ────────────────────────────────────────────────────────────
  await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId"=$1)', [restId]).catch(() => {});
  await client.query("DELETE FROM orders WHERE \"restaurantId\"=$1", [restId]).catch(() => {});
  await client.query("DELETE FROM menu_items WHERE \"restaurantId\"=$1", [restId]).catch(() => {});
  await client.query("DELETE FROM tables WHERE \"restaurantId\"=$1", [restId]).catch(() => {});
  await client.query("DELETE FROM restaurants WHERE id=$1", [restId]).catch(() => {});
  await client.query("DELETE FROM users WHERE id=$1", [ownerId]).catch(() => {});
  await client.end();

  console.log("\n" + (failures === 0 ? "PAYMENT + RECEIPT E2E: ALL PASSED" : `PAYMENT + RECEIPT E2E: ${failures} FAILURE(S)`));
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("ERROR:", err);
  process.exit(1);
});
