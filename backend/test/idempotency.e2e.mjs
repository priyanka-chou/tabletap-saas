// E2E idempotency verification:
//   - normal retry (two sequential requests with the same orderKey)
//   - concurrent duplicate (3 parallel requests with the same orderKey —
//     kept below the public-order rate limit of 5/table/minute so that
//     this test isolates idempotency from rate-limiting. The 4th+ request
//     would 429 under the limiter regardless of idempotency.)
//   - DB-level check: only ONE row for the shared key
import pg from "pg";
import "dotenv/config";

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

async function main() {
  await client.connect();
  const suffix = Date.now().toString(36);

  await client.query(
    'INSERT INTO users (id, name, email, password, role, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())',
    ["idemp_" + suffix, "Idemp", "idemp" + suffix + "@t.local", "x", "OWNER"],
  );
  const rest = await client.query(
    'INSERT INTO restaurants (id, "ownerId", name, slug, "updatedAt") VALUES ($1,$2,$3,$4, now()) RETURNING id',
    ["idemprest_" + suffix, "idemp_" + suffix, "Idemp Rest", "idemp-" + suffix],
  );
  const restId = rest.rows[0].id;
  await client.query(
    'INSERT INTO tables (id, "restaurantId", number, capacity, "qrToken", "updatedAt") VALUES ($1,$2,$3,4,$4, now())',
    ["idemptable_" + suffix, restId, 1, "idemp-" + suffix],
  );
  const itemRes = await client.query(
    "INSERT INTO menu_items (id, \"restaurantId\", name, category, price, available, \"updatedAt\") VALUES ($1,$2,$3,$4,100,true, now()) RETURNING id",
    ["idempitem_" + suffix, restId, "Dish", "Food"],
  );
  const itemId = itemRes.rows[0].id;

  const token = "idemp-" + suffix;
  const place = async (orderKey) => {
    const r = await fetch(`${API}/public/qr/${token}/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ menuItemId: itemId, quantity: 1 }], orderKey }),
    });
    const j = await r.json();
    // The public response is a minimal DTO (no internal order id); the
    // human-readable order number is the public identifier we compare.
    return { status: r.status, orderNumber: j?.data?.number ?? null, message: j?.message };
  };

  // ── 1. Normal retry: two sequential requests, same key ────────────────
  const key = "e2e-idemp-" + suffix;
  const first = await place(key);
  const second = await place(key);
  const normalRetryOk =
    first.status === 201 &&
    second.status === 201 &&
    first.orderNumber !== null &&
    first.orderNumber === second.orderNumber;
  console.log("NORMAL RETRY:", JSON.stringify({ first, second, normalRetryOk }));

  // ── 2. Concurrent duplicate: 3 parallel requests, same key ────────────
  const concurrent = await Promise.all(Array.from({ length: 3 }, () => place(key)));
  const uniqueOrderNumbers = new Set(concurrent.map((r) => r.orderNumber));
  const all201 = concurrent.every((r) => r.status === 201);
  const concurrentOk = all201 && uniqueOrderNumbers.size === 1;
  console.log(
    "CONCURRENT:",
    JSON.stringify({
      requests: 3,
      uniqueOrderNumbers: uniqueOrderNumbers.size,
      all201,
      concurrentOk,
      numbers: Array.from(uniqueOrderNumbers),
      statuses: concurrent.map((r) => r.status),
      messages: concurrent.map((r) => r.message),
    }),
  );

  // ── 3. DB-level check: exactly ONE row for the shared key ─────────────
  const rows = await client.query(
    'SELECT id, number, status FROM orders WHERE "orderKey"=$1',
    [key],
  );
  const dbOk = rows.rows.length === 1;
  console.log("DB ROWS:", JSON.stringify({ count: rows.rows.length, dbOk, rows: rows.rows }));

  // ── Cleanup ─────────────────────────────────────────────────────────────
  await client.query('DELETE FROM orders WHERE "orderKey"=$1', [key]);
  await client.query("DELETE FROM menu_items WHERE id=$1", [itemId]);
  await client.query("DELETE FROM tables WHERE \"restaurantId\"=$1", [restId]);
  await client.query("DELETE FROM restaurants WHERE id=$1", [restId]);
  await client.query("DELETE FROM users WHERE id=$1", ["idemp_" + suffix]);
  await client.end();

  const pass = normalRetryOk && concurrentOk && dbOk;
  console.log(pass ? "IDEMPOTENCY: PASS" : "IDEMPOTENCY: FAIL");
  process.exit(pass ? 0 : 1);
}

main().catch((err) => {
  console.error("ERROR:", err);
  process.exit(1);
});
