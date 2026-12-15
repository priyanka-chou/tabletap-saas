import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * PHASE 15 — mocked unit tests for plan-limit enforcement:
 *   - FREE_TRIAL (5 tables / 20 menu items) and BASIC (10 / 100) reject
 *     at-limit creation with 403 + stable code PLAN_LIMIT_REACHED.
 *   - PRO (null limits) and subscription-less restaurants are unlimited.
 *   - The ADMIN_EMAIL owner's restaurant is exempt.
 *   - The error envelope carries `code` only when the AppError has one
 *     (additive, backward compatible).
 * No database required: the tx client is stubbed in-memory.
 *
 * Run: npm run build && node --test test/phase15-planlimits-unit.test.mjs
 */

const { assertWithinPlanLimit, PLAN_LIMIT_REACHED_CODE } = await import(
  "../dist/services/planLimits.service.js"
);
const { errorHandler } = await import("../dist/middlewares/error.middleware.js");
const { AppError } = await import("../dist/error/AppError.js");

const savedAdminEmail = process.env.ADMIN_EMAIL;
afterEach(() => {
  if (savedAdminEmail === undefined) delete process.env.ADMIN_EMAIL;
  else process.env.ADMIN_EMAIL = savedAdminEmail;
});

const PLANS = {
  FREE_TRIAL: { name: "Free Trial", maxTables: 5, maxMenuItems: 20 },
  BASIC: { name: "Basic", maxTables: 10, maxMenuItems: 100 },
  PRO: { name: "Pro", maxTables: null, maxMenuItems: null },
};

function stubTx({ plan = null, ownerEmail = "owner@test.local", tables = 0, menuItems = 0, hasRestaurant = true } = {}) {
  return {
    restaurant: {
      findUnique: async () => (hasRestaurant ? { ownerId: "owner-1" } : null),
    },
    user: {
      findUnique: async () => ({ email: ownerEmail }),
    },
    subscription: {
      findUnique: async () => (plan ? { plan } : null),
    },
    table: { count: async () => tables },
    menuItem: { count: async () => menuItems },
  };
}

const isLimitError = (limit, label) => (err) =>
  err.status === 403 &&
  err.code === PLAN_LIMIT_REACHED_CODE &&
  err.message.includes(`up to ${limit} ${label}`);

test("trial: 5th table allowed, 6th would exceed (count=5 rejects)", async () => {
  delete process.env.ADMIN_EMAIL;
  await assertWithinPlanLimit(stubTx({ plan: PLANS.FREE_TRIAL, tables: 4 }), "rest-1", "tables");
  await assert.rejects(
    assertWithinPlanLimit(stubTx({ plan: PLANS.FREE_TRIAL, tables: 5 }), "rest-1", "tables"),
    isLimitError(5, "tables"),
  );
});

test("trial menu: at 20 rejects with menu-items message; below passes", async () => {
  delete process.env.ADMIN_EMAIL;
  await assertWithinPlanLimit(stubTx({ plan: PLANS.FREE_TRIAL, menuItems: 19 }), "rest-1", "menuItems");
  await assert.rejects(
    assertWithinPlanLimit(stubTx({ plan: PLANS.FREE_TRIAL, menuItems: 20 }), "rest-1", "menuItems"),
    isLimitError(20, "menu items"),
  );
});

test("basic: table limit 10 and menu limit 100 enforced", async () => {
  delete process.env.ADMIN_EMAIL;
  await assert.rejects(
    assertWithinPlanLimit(stubTx({ plan: PLANS.BASIC, tables: 10 }), "rest-1", "tables"),
    isLimitError(10, "tables"),
  );
  await assert.rejects(
    assertWithinPlanLimit(stubTx({ plan: PLANS.BASIC, menuItems: 100 }), "rest-1", "menuItems"),
    isLimitError(100, "menu items"),
  );
  await assertWithinPlanLimit(stubTx({ plan: PLANS.BASIC, tables: 9, menuItems: 99 }), "rest-1", "tables");
});

test("pro: null limits are unlimited at any count", async () => {
  delete process.env.ADMIN_EMAIL;
  await assertWithinPlanLimit(stubTx({ plan: PLANS.PRO, tables: 999 }), "rest-1", "tables");
  await assertWithinPlanLimit(stubTx({ plan: PLANS.PRO, menuItems: 999 }), "rest-1", "menuItems");
});

test("no subscription row: unlimited (mirrors authenticate semantics)", async () => {
  delete process.env.ADMIN_EMAIL;
  await assertWithinPlanLimit(stubTx({ plan: null, tables: 50 }), "rest-1", "tables");
});

test("super-admin owner is exempt even at/over the limit", async () => {
  process.env.ADMIN_EMAIL = "operator@test.local";
  await assertWithinPlanLimit(
    stubTx({ plan: PLANS.FREE_TRIAL, tables: 25, ownerEmail: "Operator@Test.Local" }),
    "rest-1",
    "tables",
  );
});

test("envelope: AppError code is included when present, omitted otherwise", () => {
  const invoke = (err) => {
    const res = {
      statusCode: undefined,
      body: undefined,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    errorHandler(err, {}, res, () => {});
    return res;
  };

  const withCode = invoke(new AppError("limit hit", 403, PLAN_LIMIT_REACHED_CODE));
  assert.equal(withCode.statusCode, 403);
  assert.equal(withCode.body.code, "PLAN_LIMIT_REACHED");

  const plain = invoke(new AppError("plain", 400));
  assert.equal("code" in plain.body, false, "existing envelopes stay unchanged");
});
