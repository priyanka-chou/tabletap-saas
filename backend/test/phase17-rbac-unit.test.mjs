import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

/**
 * PHASE 17 — mocked unit tests for RBAC:
 *   - requireRole: owner always passes; staff only listed roles; no
 *     principal → 401; denied → 403 (deny by default).
 *   - mapStaffRole: stored strings → canonical keys, unknown → WAITER.
 *   - assertActorCanTransition: the per-role order-transition matrix.
 *   - authenticate staff branch: active+matching tv passes with a staff
 *     principal; inactive/revoked/deleted → 401; suspended/expired → 403.
 * Prisma delegates are stubbed — no database required.
 *
 * Run: npm run build && node --test test/phase17-rbac-unit.test.mjs
 */

const { prisma } = await import("../dist/config/prisma.js");
const { requireRole } = await import("../dist/middlewares/requireRole.js");
const { mapStaffRole } = await import("../dist/types/auth-user.js");
const { assertActorCanTransition } = await import("../dist/services/orders.service.js");
const { authenticate } = await import("../dist/middlewares/authenticate.js");

const SECRET = "phase17-unit-secret";
process.env.JWT_SECRET = SECRET;
delete process.env.ADMIN_EMAIL;

const originals = {
  staffFindUnique: prisma.staff.findUnique,
  restaurantFindUnique: prisma.restaurant.findUnique,
  subscriptionFindUnique: prisma.subscription.findUnique,
  userFindUnique: prisma.user.findUnique,
};
afterEach(() => {
  prisma.staff.findUnique = originals.staffFindUnique;
  prisma.restaurant.findUnique = originals.restaurantFindUnique;
  prisma.subscription.findUnique = originals.subscriptionFindUnique;
  prisma.user.findUnique = originals.userFindUnique;
});

// ── requireRole ─────────────────────────────────────────────────────────────

function runRequireRole(allowed, principal) {
  const req = { principal };
  let outcome = null;
  requireRole(...allowed)(req, {}, (err) => {
    outcome = err ? { status: err.status } : { status: 200 };
  });
  return outcome;
}

test("requireRole: owner always passes; staff only when listed", () => {
  assert.deepEqual(runRequireRole(["OWNER", "MANAGER"], { kind: "owner", id: "o1" }), { status: 200 });
  assert.deepEqual(runRequireRole(["OWNER", "MANAGER"], { kind: "staff", staffRole: "MANAGER" }), { status: 200 });
  assert.deepEqual(runRequireRole(["OWNER", "MANAGER"], { kind: "staff", staffRole: "WAITER" }), { status: 403 });
  assert.deepEqual(runRequireRole(["OWNER"], { kind: "staff", staffRole: "MANAGER" }), { status: 403 });
});

test("requireRole: no principal → 401 (deny by default)", () => {
  assert.deepEqual(runRequireRole(["OWNER"], undefined), { status: 401 });
});

// ── role mapping ────────────────────────────────────────────────────────────

test("mapStaffRole maps stored strings and fails closed to WAITER", () => {
  assert.equal(mapStaffRole("Manager"), "MANAGER");
  assert.equal(mapStaffRole("Waiter"), "WAITER");
  assert.equal(mapStaffRole("Kitchen Staff"), "KITCHEN");
  assert.equal(mapStaffRole("Cashier"), "CASHIER");
  assert.equal(mapStaffRole("Superuser"), "WAITER");
});

// ── order transition matrix ─────────────────────────────────────────────────

const owner = { kind: "owner" };
const as = (staffRole) => ({ kind: "staff", staffRole });

test("transitions: owner/manager retain all valid moves", () => {
  for (const from of ["New", "Preparing", "Ready", "Served"]) {
    assert.doesNotThrow(() => assertActorCanTransition(owner, from, "Cancelled"));
  }
  assert.doesNotThrow(() => assertActorCanTransition(as("MANAGER"), "New", "Preparing"));
  assert.doesNotThrow(() => assertActorCanTransition(as("MANAGER"), "Served", "Completed"));
  assert.doesNotThrow(() => assertActorCanTransition(undefined, "New", "Preparing"));
});

test("transitions: WAITER may serve and cancel only before preparation", () => {
  assert.doesNotThrow(() => assertActorCanTransition(as("WAITER"), "Ready", "Served"));
  assert.doesNotThrow(() => assertActorCanTransition(as("WAITER"), "New", "Cancelled"));
  assert.throws(() => assertActorCanTransition(as("WAITER"), "New", "Preparing"), /permission/);
  assert.throws(() => assertActorCanTransition(as("WAITER"), "Preparing", "Cancelled"), /permission/);
  assert.throws(() => assertActorCanTransition(as("WAITER"), "Served", "Completed"), /permission/);
});

test("transitions: KITCHEN may only advance New→Preparing→Ready", () => {
  assert.doesNotThrow(() => assertActorCanTransition(as("KITCHEN"), "New", "Preparing"));
  assert.doesNotThrow(() => assertActorCanTransition(as("KITCHEN"), "Preparing", "Ready"));
  assert.throws(() => assertActorCanTransition(as("KITCHEN"), "Ready", "Served"), /permission/);
  assert.throws(() => assertActorCanTransition(as("KITCHEN"), "New", "Cancelled"), /permission/);
});

test("transitions: CASHIER may only complete from Served", () => {
  assert.doesNotThrow(() => assertActorCanTransition(as("CASHIER"), "Served", "Completed"));
  assert.throws(() => assertActorCanTransition(as("CASHIER"), "Ready", "Served"), /permission/);
  assert.throws(() => assertActorCanTransition(as("CASHIER"), "New", "Preparing"), /permission/);
});

// ── authenticate staff branch ───────────────────────────────────────────────

function stubStaffSurface({ staff, restaurantStatus = "Active", sub = null }) {
  prisma.staff.findUnique = async () => staff;
  prisma.restaurant.findUnique = async () => ({
    id: "rest-1",
    status: restaurantStatus,
  });
  prisma.subscription.findUnique = async () => sub;
}

function staffToken(overrides = {}) {
  return jwt.sign(
    {
      id: "staff-1",
      email: "waiter@test.local",
      kind: "staff",
      staffRole: "WAITER",
      restaurantId: "rest-1",
      tv: 2,
      role: "STAFF",
      ...overrides,
    },
    SECRET,
    { expiresIn: "5m" },
  );
}

async function runStaffAuth(token) {
  const req = {
    headers: { authorization: `Bearer ${token}` },
    cookies: {},
    path: "/api/orders",
  };
  let nextCalled = false;
  await authenticate(req, {}, () => { nextCalled = true; });
  return { nextCalled, req };
}

const activeStaff = {
  id: "staff-1",
  restaurantId: "rest-1",
  name: "Wendy Waiter",
  email: "waiter@test.local",
  role: "Waiter",
  status: "Active",
  tokenVersion: 2,
};

test("authenticate staff: active + matching tv attaches staff principal", async () => {
  stubStaffSurface({ staff: activeStaff });
  const { nextCalled, req } = await runStaffAuth(staffToken());
  assert.equal(nextCalled, true);
  assert.equal(req.principal.kind, "staff");
  assert.equal(req.principal.staffRole, "WAITER");
  assert.equal(req.principal.restaurantId, "rest-1");
  assert.equal(req.user.role, "STAFF");
});

test("authenticate staff: inactive, revoked or deleted staff → 401", async () => {
  stubStaffSurface({ staff: { ...activeStaff, status: "Inactive" } });
  await assert.rejects(runStaffAuth(staffToken()), (e) => e.status === 401);

  stubStaffSurface({ staff: activeStaff });
  await assert.rejects(
    runStaffAuth(staffToken({ tv: 1 })),
    (e) => e.status === 401,
    "stale tokenVersion must be rejected",
  );

  stubStaffSurface({ staff: null });
  await assert.rejects(runStaffAuth(staffToken()), (e) => e.status === 401);
});

test("authenticate staff: suspended restaurant → 403; expired subscription → 403", async () => {
  stubStaffSurface({ staff: activeStaff, restaurantStatus: "Suspended" });
  await assert.rejects(runStaffAuth(staffToken()), (e) => e.status === 403);

  stubStaffSurface({
    staff: activeStaff,
    sub: { status: "EXPIRED", endsAt: new Date(Date.now() + 864e5) },
  });
  await assert.rejects(runStaffAuth(staffToken()), (e) => e.status === 403);
});
