import pg from "pg";
import jwt from "jsonwebtoken";
import "dotenv/config";

/**
 * Security smoke test: a single, read-mostly pass over the hardened
 * surfaces (auth, isolation, QR validation, price/restaurantId
 * manipulation, admin authorization, suspended-restaurant blocking,
 * invalid status transitions). Run against a live backend on
 * http://localhost:3001 with a real Postgres.
 *
 *   cd backend
 *   node test/security-smoke.mjs
 *
 * All test data is seeded with a unique suffix and cleaned up at the end,
 * so the script is safe to re-run.
 *
 * The admin suspend/enable flow is exercised with a *dedicated admin
 * user* whose email matches ADMIN_EMAIL but whose own restaurant (C) is
 * never suspended. This is important because the `authenticate`
 * middleware re-checks the CALLER's restaurant status on every request —
 * so the admin's JWT can only be used to suspend other restaurants while
 * their own stays Active.
 */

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
  console.error("ADMIN_EMAIL is not set in backend/.env — cannot run the admin checks.");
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

  // ── Seed two isolated owners/restaurants ───────────────────────────────
  // A: the "victim" restaurant we will suspend.
  // B: an unrelated restaurant (must be unaffected by A's suspension).
  // The admin user (email = ADMIN_EMAIL) is a REAL user in the `users`
  // table (the operator's own restaurant owner account); we look them up
  // by email rather than creating a duplicate row.
  const mkOwner = async (tag, email) => {
    const uid = (
      await client.query(
        'INSERT INTO users (id, name, email, password, role, "updatedAt") VALUES ($1,$2,$3,$4,$5, now()) RETURNING id',
        ["sec" + tag + "_" + suffix, "Sec " + tag, email, "x", "OWNER"],
      )
    ).rows[0].id;
    const restId = (
      await client.query(
        'INSERT INTO restaurants (id, "ownerId", name, slug, "updatedAt") VALUES ($1,$2,$3,$4, now()) RETURNING id',
        ["secrest" + tag + "_" + suffix, uid, "Sec " + tag, "sec" + tag.toLowerCase() + "-" + suffix],
      )
    ).rows[0].id;
    return { uid, restId };
  };
  const A = await mkOwner("A", "secA" + suffix + "@t.local");
  const B = await mkOwner("B", "secB" + suffix + "@t.local");

  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", "updatedAt") VALUES ($1,$2,$3,4,$4, now())',
    ["sectable_" + suffix, A.restId, 1, "secqr-" + suffix],
  );
  const tableAId = (await client.query('SELECT id FROM tables WHERE "restaurantId"=$1', [A.restId])).rows[0].id;
  const itemIdA = (
    await client.query(
      "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,'Sec Dish','Food',100,true, now()) RETURNING id",
      ["secitem_" + suffix, A.restId],
    )
  ).rows[0].id;

  const adminRow = await client.query("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [ADMIN_EMAIL]);
  if (adminRow.rows.length === 0) {
    console.error("No user with email " + ADMIN_EMAIL + " exists in the DB. Create the operator's account first, then re-run.");
    process.exit(1);
  }
  const adminUid = adminRow.rows[0].id;

  const tokA = jwt.sign(
    { id: A.uid, name: "Sec A", email: "secA" + suffix + "@t.local", role: "OWNER" },
    SECRET,
    { expiresIn: "5m" },
  );
  const tokB = jwt.sign(
    { id: B.uid, name: "Sec B", email: "secB" + suffix + "@t.local", role: "OWNER" },
    SECRET,
    { expiresIn: "5m" },
  );
  // The admin's JWT is minted as the REAL admin user (the operator's
  // account in the users table). Their own restaurant stays Active for
  // the whole test, so the admin's JWT keeps passing `authenticate` on
  // every call (the middleware re-checks the CALLER's restaurant status).
  const tokAdmin = jwt.sign(
    { id: adminUid, name: "Admin", email: ADMIN_EMAIL, role: "OWNER" },
    SECRET,
    { expiresIn: "5m" },
  );

  console.log("\n── 1. Authentication basics ─────────────────────────────────");
  const noAuth = await call("GET", "/orders");
  check("GET /orders without a JWT → 401", noAuth.status === 401, noAuth);

  const badAuth = await call("GET", "/orders", { auth: "bogus." + Buffer.from("x").toString("base64") + "." + Buffer.from("y").toString("base64") });
  check("GET /orders with a malformed JWT → 401", badAuth.status === 401, badAuth);

  console.log("\n── 2. Restaurant isolation ──────────────────────────────────");
  const aOrder = await call("POST", "/orders", {
    auth: tokA,
    body: {
      items: [{ name: "Sec Dish", quantity: 1, price: 100, menuItemId: itemIdA }],
      orderKey: "sec-order-" + suffix,
    },
  });
  check("A creates an order on A's restaurant → 201", aOrder.status === 201, aOrder);
  const orderIdA = aOrder.json?.data?.id;

  const foreignGet = await call("GET", "/orders/" + orderIdA, { auth: tokB });
  check("B reads A's order by id → 404 (isolation)", foreignGet.status === 404, foreignGet);

  const foreignCreate = await call("POST", "/orders", {
    auth: tokB,
    body: {
      tableId: tableAId,
      items: [{ name: "X", quantity: 1, price: 10 }],
      orderKey: "sec-foreign-" + suffix,
    },
  });
  check("B creates an order with A's tableId → 404", foreignCreate.status === 404, foreignCreate);

  console.log("\n── 3. QR token validation ───────────────────────────────────");
  const badQrMenu = await call("GET", "/public/qr/does-not-exist-" + suffix + "/menu");
  check("GET /public/qr/<bogus>/menu → 400 (invalid QR)", badQrMenu.status === 400, badQrMenu);
  const badQrOrder = await call("POST", "/public/qr/does-not-exist-" + suffix + "/orders", {
    body: { items: [{ menuItemId: itemIdA, quantity: 1 }] },
  });
  check("POST /public/qr/<bogus>/orders → 400 (invalid QR)", badQrOrder.status === 400, badQrOrder);

  const goodQrMenu = await call("GET", "/public/qr/secqr-" + suffix + "/menu");
  check("GET /public/qr/<valid>/menu → 200", goodQrMenu.status === 200, goodQrMenu);

  console.log("\n── 4. Client price / restaurantId manipulation ────────────");
  // The public order endpoint resolves restaurant + price from the DB
  // (never from the request body), so a client-supplied `restaurantId`,
  // `price`, `tax`, or `total` has no effect on the persisted order.
  const manipulated = await call("POST", "/public/qr/secqr-" + suffix + "/orders", {
    body: {
      items: [{ menuItemId: itemIdA, quantity: 2 }],
      restaurantId: B.restId,
      price: 1,
      tax: 0,
      total: 1,
      orderKey: "sec-manip-" + suffix,
    },
  });
  const manipOrder = manipulated.json?.data ?? {};
  // The public response is a minimal DTO (no restaurantId), so verify the
  // tenant/price server-side in the persisted row.
  const manipRow = await client.query(
    'SELECT "restaurantId", subtotal, total FROM orders WHERE "restaurantId"=$1 AND number=$2',
    [A.restId, manipOrder.number],
  );
  check(
    "Client-supplied restaurantId/price/total are ignored (order belongs to A, subtotal=200)",
    manipulated.status === 201 &&
      manipOrder.subtotal === 200 &&
      manipOrder.total === 200 &&
      manipRow.rows.length === 1 &&
      manipRow.rows[0].restaurantId === A.restId &&
      manipRow.rows[0].subtotal === 200 &&
      manipRow.rows[0].total === 200,
    { manipOrder, manipRow: manipRow.rows },
  );

  console.log("\n── 5. Invalid status transitions ──────────────────────────");
  // Use a *separate* order so the workflow checks are independent of the
  // earlier order (which was cancelled below in a different section).
  const statusOrder = await call("POST", "/orders", {
    auth: tokA,
    body: {
      items: [{ name: "Sec Dish", quantity: 1, price: 100, menuItemId: itemIdA }],
      orderKey: "sec-status-" + suffix,
    },
  });
  check("A creates a status-test order → 201", statusOrder.status === 201, statusOrder);
  const statusOrderId = statusOrder.json?.data?.id;

  const skipStep = await call("PATCH", "/orders/" + statusOrderId + "/status", {
    auth: tokA,
    body: { status: "Completed" },
  });
  check("New → Completed (skipping steps) → 400", skipStep.status === 400, skipStep);

  const legalStep = await call("PATCH", "/orders/" + statusOrderId + "/status", {
    auth: tokA,
    body: { status: "Preparing" },
  });
  check("New → Preparing (legal) → 200", legalStep.status === 200, legalStep);

  const backStep = await call("PATCH", "/orders/" + statusOrderId + "/status", {
    auth: tokA,
    body: { status: "New" },
  });
  check("Preparing → New (backwards) → 400", backStep.status === 400, backStep);

  const cancelStep = await call("PATCH", "/orders/" + statusOrderId + "/status", {
    auth: tokA,
    body: { status: "Cancelled" },
  });
  check("Preparing → Cancelled (legal) → 200", cancelStep.status === 200, cancelStep);

  const terminalNoOp = await call("PATCH", "/orders/" + statusOrderId + "/status", {
    auth: tokA,
    body: { status: "Cancelled" },
  });
  check("Cancelled → Cancelled (no-op) → 200", terminalNoOp.status === 200, terminalNoOp);

  console.log("\n── 6. Admin authorization ─────────────────────────────────");
  const adminList = await call("GET", "/admin/restaurants", { auth: tokAdmin });
  check("Admin (ADMIN_EMAIL) lists /admin/restaurants → 200", adminList.status === 200, adminList);

  const nonAdmin = await call("GET", "/admin/restaurants", { auth: tokB });
  check("Non-admin calls /admin/restaurants → 403", nonAdmin.status === 403, nonAdmin);

  const adminSubs = await call("GET", "/admin/subscriptions", { auth: tokAdmin });
  check("Admin lists /admin/subscriptions → 200", adminSubs.status === 200, adminSubs);

  const adminActivity = await call("GET", "/admin/activity", { auth: tokAdmin });
  check("Admin reads /admin/activity → 200", adminActivity.status === 200, adminActivity);

  console.log("\n── 7. Suspended restaurant blocks authenticated access ───");
  const suspend = await call("PATCH", "/admin/restaurants/" + A.restId + "/status", {
    auth: tokAdmin,
    body: { status: "Suspended" },
  });
  check("Admin suspends A → 200", suspend.status === 200, suspend);

  const suspendedMe = await call("GET", "/auth/me", { auth: tokA });
  check("Suspended A hits /auth/me → 403", suspendedMe.status === 403, suspendedMe);
  const suspendedOrder = await call("GET", "/orders", { auth: tokA });
  check("Suspended A hits /orders → 403", suspendedOrder.status === 403, suspendedOrder);

  // B's account is independent: A's suspension must not affect B.
  const bUnaffected = await call("GET", "/orders", { auth: tokB });
  check("B (unrelated) hits /orders while A is suspended → 200", bUnaffected.status === 200, bUnaffected);

  // The admin's own restaurant (C) is still Active, so the admin keeps
  // working throughout the suspension.
  const adminStillWorks = await call("GET", "/admin/restaurants", { auth: tokAdmin });
  check("Admin still works while A is suspended → 200", adminStillWorks.status === 200, adminStillWorks);

  const reenable = await call("PATCH", "/admin/restaurants/" + A.restId + "/status", {
    auth: tokAdmin,
    body: { status: "Active" },
  });
  check("Admin re-enables A → 200", reenable.status === 200, reenable);
  const backOnline = await call("GET", "/orders", { auth: tokA });
  check("Re-enabled A hits /orders → 200", backOnline.status === 200, backOnline);

  // ── Cleanup ────────────────────────────────────────────────────────────
  for (const restId of [A.restId, B.restId]) {
    await client.query('DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId"=$1)', [restId]).catch(() => {});
    await client.query("DELETE FROM orders WHERE \"restaurantId\"=$1", [restId]).catch(() => {});
    await client.query("DELETE FROM menu_items WHERE \"restaurantId\"=$1", [restId]).catch(() => {});
    await client.query("DELETE FROM tables WHERE \"restaurantId\"=$1", [restId]).catch(() => {});
    await client.query("DELETE FROM restaurants WHERE id=$1", [restId]).catch(() => {});
  }
  for (const uid of [A.uid, B.uid]) {
    await client.query("DELETE FROM users WHERE id=$1", [uid]).catch(() => {});
  }
  await client.end();

  console.log("\n" + (failures === 0 ? "SECURITY SMOKE: ALL PASSED" : `SECURITY SMOKE: ${failures} FAILURE(S)`));
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("ERROR:", err);
  process.exit(1);
});

