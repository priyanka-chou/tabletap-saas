import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * Mocked unit tests for the super-admin restaurant list + status endpoints.
 *
 * Unlike the live E2E suites (`admin-restaurants-search.test.mjs`,
 * `admin-authorization.test.mjs`, `security-smoke.mjs`), these tests need
 * no database, no running backend, and no environment configuration: the
 * repository singleton and the Prisma delegates it/service use are stubbed
 * in-memory per test (and restored after each one), so no records are
 * created, modified, or deleted.
 *
 * Coverage:
 *  1. setRestaurantStatus: suspend/reactivate an existing restaurant.
 *  2. setRestaurantStatus: nonexistent restaurant -> clean 404
 *     "Restaurant not found" *without* attempting an update, at both the
 *     service layer and through the PATCH handler.
 *  3. PATCH validation: missing/invalid status -> 400 before any update.
 *  4. Repository query construction: combined search + status where,
 *     skip/take pagination, and deterministic ordering
 *     (createdAt desc, id desc tiebreaker).
 *  5. Handler-level list: combined search+status+pagination envelope,
 *     no-match search (total 0), and beyond-last-page behavior.
 *  6. Invalid list query params -> 400 (validation runs before the DB).
 *  7. Platform activity stats: restaurant count, active/trialing vs
 *     expired subscription derivation, 30-day orders/revenue window,
 *     empty-database zeroes, and the adminConfigured flag.
 *
 * Route-level auth (`authenticate` + `requireSuperAdmin`) is covered by
 * the live suites and is not re-tested here; these tests exercise the
 * controller/service/repository layers directly.
 *
 * Run (from backend/):
 *
 *   npm run build && node --test test/admin-restaurants-unit.test.mjs
 *
 * (or simply `npm run test:admin-restaurants`, which builds first).
 */

const { prisma } = await import("../dist/config/prisma.js");
const { restaurantRepository } = await import(
  "../dist/repositories/restaurant.repository.js"
);
const { setRestaurantStatus, listRestaurantsAdmin, getPlatformActivity } =
  await import("../dist/services/admin.service.js");
const { listRestaurantsAdminHandler, setRestaurantStatusHandler } =
  await import("../dist/controllers/admin.controller.js");

// ── Stubbing (restored after every test) ────────────────────────────────────

const originals = {
  findRestaurantById: restaurantRepository.findRestaurantById,
  updateRestaurantStatus: restaurantRepository.updateRestaurantStatus,
  restaurantFindMany: prisma.restaurant.findMany,
  restaurantCount: prisma.restaurant.count,
  userFindMany: prisma.user.findMany,
  userFindUnique: prisma.user.findUnique,
  subscriptionFindMany: prisma.subscription.findMany,
  subscriptionFindUnique: prisma.subscription.findUnique,
  orderAggregate: prisma.order.aggregate,
};

afterEach(() => {
  restaurantRepository.findRestaurantById = originals.findRestaurantById;
  restaurantRepository.updateRestaurantStatus =
    originals.updateRestaurantStatus;
  prisma.restaurant.findMany = originals.restaurantFindMany;
  prisma.restaurant.count = originals.restaurantCount;
  prisma.user.findMany = originals.userFindMany;
  prisma.user.findUnique = originals.userFindUnique;
  prisma.subscription.findMany = originals.subscriptionFindMany;
  prisma.subscription.findUnique = originals.subscriptionFindUnique;
  prisma.order.aggregate = originals.orderAggregate;
});

// ── Fixtures & helpers ──────────────────────────────────────────────────────

function makeRestaurant(overrides = {}) {
  return {
    id: "rest-1",
    ownerId: "user-1",
    name: "Alpha Diner",
    slug: "alpha-diner",
    phone: null,
    address: null,
    status: "Active",
    createdAt: new Date("2026-01-03T00:00:00.000Z"),
    updatedAt: new Date("2026-01-03T00:00:00.000Z"),
    ...overrides,
  };
}

/**
 * Stub the repository + Prisma lookups used by setRestaurantStatus ->
 * getRestaurantAdmin. `stored` starts as a copy of `restaurant` (or null
 * for a nonexistent id) and is mutated by the update stub, mirroring a DB
 * row. Returns { calls, getStored } for assertions.
 */
function stubRestaurantStore(restaurant) {
  let stored = restaurant ? { ...restaurant } : null;
  const updateCalls = [];

  restaurantRepository.findRestaurantById = async () => stored;
  restaurantRepository.updateRestaurantStatus = async (id, status) => {
    updateCalls.push([id, status]);
    stored = { ...stored, status };
    return stored;
  };
  prisma.user.findUnique = async () => ({
    name: "Owner One",
    email: "owner1@test.local",
  });
  prisma.subscription.findUnique = async () => null;

  return { updateCalls, getStored: () => stored };
}

/**
 * Stub the Prisma delegates used by the list flow (repository findMany/
 * count, then the service's batched owner/subscription loads).
 * Returns { captured } with the findMany/count argument objects.
 */
function stubListQuery({ rows = [], total = 0, owners = [] } = {}) {
  const captured = {};
  prisma.restaurant.findMany = async (args) => {
    captured.findMany = args;
    return rows;
  };
  prisma.restaurant.count = async (args) => {
    captured.count = args;
    return total;
  };
  prisma.user.findMany = async () => owners;
  prisma.subscription.findMany = async () => [];
  return captured;
}

/** Invoke an asyncHandler-wrapped handler with fake req/res/next. */
function invokeHandler(handler, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: undefined,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve({ res: this, error: null });
        return this;
      },
    };
    handler(req, res, (err) => resolve({ res, error: err ?? null }));
  });
}

const patchReq = (body) => ({ params: { id: "rest-1" }, body });

// ── 1-2. setRestaurantStatus service behavior ───────────────────────────────

test("service: suspends an existing restaurant and returns the updated admin row", async () => {
  const { updateCalls } = stubRestaurantStore(makeRestaurant());

  const row = await setRestaurantStatus("rest-1", "Suspended");

  assert.deepEqual(updateCalls, [["rest-1", "Suspended"]]);
  assert.equal(row.status, "Suspended");
  assert.equal(row.ownerName, "Owner One");
  assert.equal(row.ownerEmail, "owner1@test.local");
  assert.equal(row.subscription, null);
});

test("service: reactivates a suspended restaurant", async () => {
  const { updateCalls } = stubRestaurantStore(
    makeRestaurant({ status: "Suspended" }),
  );

  const row = await setRestaurantStatus("rest-1", "Active");

  assert.deepEqual(updateCalls, [["rest-1", "Active"]]);
  assert.equal(row.status, "Active");
});

test("service: nonexistent restaurant -> 404 'Restaurant not found' without attempting an update", async () => {
  const { updateCalls } = stubRestaurantStore(null);

  await assert.rejects(setRestaurantStatus("missing-id", "Suspended"), (err) => {
    assert.equal(err.status, 404);
    assert.equal(err.message, "Restaurant not found");
    return true;
  });
  assert.equal(updateCalls.length, 0, "update must not be attempted");
});

// ── 3. PATCH handler validation ─────────────────────────────────────────────

test("handler: PATCH with missing status -> 400, no update attempted", async () => {
  const { updateCalls } = stubRestaurantStore(makeRestaurant());

  const { res, error } = await invokeHandler(
    setRestaurantStatusHandler,
    patchReq({}),
  );

  assert.equal(res.statusCode, undefined);
  assert.equal(error?.status, 400);
  assert.equal(error?.message, "status must be 'Active' or 'Suspended'");
  assert.equal(updateCalls.length, 0);
});

test("handler: PATCH with invalid status -> 400, no update attempted", async () => {
  const { updateCalls } = stubRestaurantStore(makeRestaurant());

  const { res, error } = await invokeHandler(
    setRestaurantStatusHandler,
    patchReq({ status: "Closed" }),
  );

  assert.equal(res.statusCode, undefined);
  assert.equal(error?.status, 400);
  assert.equal(error?.message, "status must be 'Active' or 'Suspended'");
  assert.equal(updateCalls.length, 0);
});

test("handler: PATCH nonexistent restaurant -> 404 'Restaurant not found', no update attempted", async () => {
  const { updateCalls } = stubRestaurantStore(null);

  const { res, error } = await invokeHandler(
    setRestaurantStatusHandler,
    patchReq({ status: "Suspended" }),
  );

  assert.equal(res.statusCode, undefined);
  assert.equal(error?.status, 404);
  assert.equal(error?.message, "Restaurant not found");
  assert.equal(updateCalls.length, 0);
});

test("handler: PATCH suspend -> 200 'Restaurant suspended' with the updated row", async () => {
  stubRestaurantStore(makeRestaurant());

  const { res, error } = await invokeHandler(
    setRestaurantStatusHandler,
    patchReq({ status: "Suspended" }),
  );

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.message, "Restaurant suspended");
  assert.equal(res.body.data.status, "Suspended");
});

test("handler: PATCH reactivate -> 200 'Restaurant re-enabled'", async () => {
  stubRestaurantStore(makeRestaurant({ status: "Suspended" }));

  const { res, error } = await invokeHandler(
    setRestaurantStatusHandler,
    patchReq({ status: "Active" }),
  );

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message, "Restaurant re-enabled");
  assert.equal(res.body.data.status, "Active");
});

// ── 4. Repository query construction & deterministic ordering ──────────────

test("repository: combined search+status where, skip/take, and deterministic orderBy", async () => {
  const captured = stubListQuery({ rows: [makeRestaurant()], total: 1 });

  const { restaurants, total } = await restaurantRepository.listRestaurantsAdmin({
    search: "alpha",
    status: "Suspended",
    page: 3,
    limit: 2,
  });

  assert.equal(total, 1);
  assert.equal(restaurants.length, 1);

  const { where, skip, take, orderBy } = captured.findMany;
  assert.equal(where.status, "Suspended");
  assert.deepEqual(where.OR, [
    { name: { contains: "alpha", mode: "insensitive" } },
    { slug: { contains: "alpha", mode: "insensitive" } },
    { owner: { name: { contains: "alpha", mode: "insensitive" } } },
    { owner: { email: { contains: "alpha", mode: "insensitive" } } },
  ]);
  assert.equal(skip, 4, "page 3 / limit 2 skips 4 rows");
  assert.equal(take, 2);
  assert.deepEqual(
    orderBy,
    [{ createdAt: "desc" }, { id: "desc" }],
    "createdAt desc with id desc as the stable tiebreaker",
  );
  // The count must use the identical filter so `total` matches the search.
  assert.deepEqual(captured.count, { where });
});

test("repository: no filters -> empty where, first page, same deterministic orderBy", async () => {
  const captured = stubListQuery({ rows: [], total: 0 });

  await restaurantRepository.listRestaurantsAdmin({});

  assert.deepEqual(captured.findMany.where, {});
  assert.equal(captured.findMany.skip, 0);
  assert.equal(captured.findMany.take, 20);
  assert.deepEqual(captured.findMany.orderBy, [
    { createdAt: "desc" },
    { id: "desc" },
  ]);
});

// ── 5. List handler: combined, no-match, beyond-last-page ──────────────────

test("handler: combined search + status + pagination returns the correct envelope slice", async () => {
  const rows = [
    makeRestaurant({ id: "rest-2", ownerId: "user-2", name: "Alpha Two" }),
    makeRestaurant({ id: "rest-3", ownerId: "user-3", name: "Alpha Three" }),
  ];
  const captured = stubListQuery({
    rows,
    total: 5,
    owners: [
      { id: "user-2", name: "Owner Two", email: "owner2@test.local" },
      { id: "user-3", name: "Owner Three", email: "owner3@test.local" },
    ],
  });

  const { res, error } = await invokeHandler(listRestaurantsAdminHandler, {
    query: { search: "alpha", status: "Active", page: "2", limit: "2" },
  });

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.total, 5);
  assert.equal(res.body.data.page, 2);
  assert.equal(res.body.data.limit, 2);
  assert.equal(res.body.data.totalPages, 3);
  assert.equal(res.body.data.restaurants.length, 2);
  assert.equal(res.body.data.restaurants[0].ownerName, "Owner Two");
  assert.equal(res.body.data.restaurants[1].ownerEmail, "owner3@test.local");

  assert.equal(captured.findMany.where.status, "Active");
  assert.equal(captured.findMany.where.OR.length, 4);
  assert.equal(captured.findMany.skip, 2);
  assert.equal(captured.findMany.take, 2);
  assert.deepEqual(captured.findMany.orderBy, [
    { createdAt: "desc" },
    { id: "desc" },
  ]);
});

test("handler: no-match search -> 200 with empty restaurants, total 0, totalPages 0", async () => {
  const captured = stubListQuery({ rows: [], total: 0 });

  const { res, error } = await invokeHandler(listRestaurantsAdminHandler, {
    query: { search: "zzzz-no-match" },
  });

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.restaurants, []);
  assert.equal(res.body.data.total, 0);
  assert.equal(res.body.data.totalPages, 0);
  assert.equal(res.body.data.page, 1);
  assert.equal(
    captured.findMany.where.OR[0].name.contains,
    "zzzz-no-match",
    "the search term must be pushed into the where clause",
  );
});

test("handler: beyond-last page -> 200 empty slice with correct total/totalPages, skipped to the requested page", async () => {
  const captured = stubListQuery({ rows: [], total: 25 });

  const { res, error } = await invokeHandler(listRestaurantsAdminHandler, {
    query: { page: "99", limit: "20" },
  });

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.restaurants, []);
  assert.equal(res.body.data.total, 25);
  assert.equal(res.body.data.totalPages, 2);
  assert.equal(res.body.data.page, 99);
  assert.equal(captured.findMany.skip, 98 * 20);
  assert.equal(captured.findMany.take, 20);
});

test("service: list paginates totalPages from the filtered total", async () => {
  stubListQuery({ rows: [makeRestaurant()], total: 21 });

  const result = await listRestaurantsAdmin({ page: 2, limit: 20 });

  assert.equal(result.total, 21);
  assert.equal(result.totalPages, 2);
  assert.equal(result.page, 2);
  assert.equal(result.limit, 20);
});

// ── 6. Invalid list params rejected before any DB access ───────────────────

test("handler: invalid list query params -> 400", async () => {
  const badQueries = [
    { page: "0" },
    { page: "1.5" },
    { page: "abc" },
    { limit: "0" },
    { limit: "101" },
    { status: "active" },
    { status: "Bogus" },
  ];
  for (const query of badQueries) {
    const { res, error } = await invokeHandler(listRestaurantsAdminHandler, {
      query,
    });
    assert.equal(res.statusCode, undefined, JSON.stringify(query));
    assert.equal(error?.status, 400, JSON.stringify(query));
  }
});

// ── 7. Platform activity statistics ─────────────────────────────────────────

/**
 * Stub the delegates getPlatformActivity uses. Subscription counts are
 * routed by inspecting the where clause (the "active" query carries
 * `status: { in: [...] }`), mirroring how Prisma would apply them.
 */
function stubActivity({
  restaurantTotal = 0,
  suspended = 0,
  active = 0,
  expired = 0,
  orders = 0,
  revenue = null,
} = {}) {
  const captured = { restaurantCounts: [], subscriptionCounts: [], aggregate: null };
  prisma.restaurant.count = async (args) => {
    captured.restaurantCounts.push(args);
    return args?.where?.status === "Suspended" ? suspended : restaurantTotal;
  };
  prisma.subscription.count = async (args) => {
    captured.subscriptionCounts.push(args);
    return args?.where?.status?.in ? active : expired;
  };
  prisma.order.aggregate = async (args) => {
    captured.aggregate = args;
    return { _count: { _all: orders }, _sum: { total: revenue } };
  };
  return captured;
}

test("activity: valid TRIALING counts as active and expiry is derived (regression: Active showed 0 despite a live trial)", async () => {
  const before = Date.now();
  const captured = stubActivity({
    restaurantTotal: 15,
    suspended: 2,
    active: 7,
    expired: 3,
    orders: 11,
    revenue: 12345,
  });

  const result = await getPlatformActivity();
  const after = Date.now();

  // Restaurant counts come from the restaurants table (not users).
  assert.equal(captured.restaurantCounts.length, 2);
  assert.equal(captured.restaurantCounts[0], undefined, "total = unfiltered restaurant count");
  assert.deepEqual(captured.restaurantCounts[1], { where: { status: "Suspended" } });

  // Active = ACTIVE or TRIALING with endsAt null/in the future.
  const [activeWhere, expiredWhere] = captured.subscriptionCounts.map((a) => a.where);
  assert.deepEqual(activeWhere.status.in, ["ACTIVE", "TRIALING"]);
  assert.equal(activeWhere.OR[0].endsAt, null);
  const activeBoundary = activeWhere.OR[1].endsAt.gte;
  assert.ok(activeBoundary instanceof Date);
  assert.ok(activeBoundary.getTime() >= before && activeBoundary.getTime() <= after);

  // Expired = stored EXPIRED/CANCELLED or endsAt in the past, on the same
  // boundary instant — the two wheres partition all subscriptions.
  assert.equal(expiredWhere.OR[0].status, "EXPIRED");
  assert.equal(expiredWhere.OR[1].status, "CANCELLED");
  assert.equal(
    expiredWhere.OR[2].endsAt.lt.getTime(),
    activeBoundary.getTime(),
    "active/expired must share one 'now' boundary (no gap, no overlap)",
  );

  // Orders/revenue: last 30 days by placedAt, non-cancelled, sum of total.
  assert.deepEqual(captured.aggregate.where.status, { not: "Cancelled" });
  const placedGte = captured.aggregate.where.placedAt.gte.getTime();
  assert.ok(placedGte >= before - 30 * 24 * 60 * 60 * 1000 - 5 && placedGte <= after - 30 * 24 * 60 * 60 * 1000 + 5);
  assert.deepEqual(captured.aggregate._sum, { total: true });
  assert.deepEqual(captured.aggregate._count, { _all: true });

  assert.equal(result.restaurantCount, 15);
  assert.equal(result.suspendedRestaurantCount, 2);
  assert.equal(result.activeSubscriptionCount, 7);
  assert.equal(result.expiredSubscriptionCount, 3);
  assert.equal(result.recentOrders30d, 11);
  assert.equal(result.recentRevenue30d, 12345);
  assert.equal(typeof result.adminConfigured, "boolean");
});

test("activity: empty database yields zeroes (null revenue sum -> 0) and adminConfigured reflects env without exposing it", async () => {
  stubActivity({});
  const previous = process.env.ADMIN_EMAIL;
  try {
    process.env.ADMIN_EMAIL = "  Admin@Test.Local ";
    const configured = await getPlatformActivity();
    assert.equal(configured.adminConfigured, true);
    assert.ok(
      !JSON.stringify(configured).includes("@"),
      "the admin email itself must never appear in the payload",
    );

    delete process.env.ADMIN_EMAIL;
    const unconfigured = await getPlatformActivity();
    assert.equal(unconfigured.adminConfigured, false);

    for (const result of [configured, unconfigured]) {
      assert.equal(result.restaurantCount, 0);
      assert.equal(result.suspendedRestaurantCount, 0);
      assert.equal(result.activeSubscriptionCount, 0);
      assert.equal(result.expiredSubscriptionCount, 0);
      assert.equal(result.recentOrders30d, 0);
      assert.equal(result.recentRevenue30d, 0, "null _sum.total must map to 0");
    }
  } finally {
    if (previous === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = previous;
  }
});
