import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * Unit tests for GET /api/subscription's "no subscription yet" contract:
 *
 *   - subscription present                      -> 200 with subscription data
 *   - restaurant present, subscription absent   -> 200 with `data: null`
 *   - restaurant absent                         -> 404 "Restaurant not found"
 *   - unauthenticated                           -> 401
 *   - subscription's plan missing               -> 404 "Plan not found"
 *
 * Unlike the live-server E2E suites in this folder, these tests need no
 * database, no running backend, and no environment configuration: the
 * repository singleton is stubbed in-memory per test (and restored after
 * each one), so Prisma is never queried and no records are created or
 * modified.
 *
 * Run (from backend/):
 *
 *   npm run build && node --test test/subscription-get.test.mjs
 *
 * (or simply `npm run test:subscription-get`, which builds first).
 */

const { restaurantRepository } = await import(
  "../dist/repositories/restaurant.repository.js"
);
const { getMySubscription } = await import(
  "../dist/services/restaurant.service.js"
);
const { getMySubscriptionHandler } = await import(
  "../dist/controllers/subscription.controller.js"
);

// ── In-memory repository stubbing ───────────────────────────────────────────

const originals = {
  findRestaurantByOwnerId: restaurantRepository.findRestaurantByOwnerId,
  findSubscriptionByRestaurantId:
    restaurantRepository.findSubscriptionByRestaurantId,
  findPlanById: restaurantRepository.findPlanById,
};

afterEach(() => {
  restaurantRepository.findRestaurantByOwnerId =
    originals.findRestaurantByOwnerId;
  restaurantRepository.findSubscriptionByRestaurantId =
    originals.findSubscriptionByRestaurantId;
  restaurantRepository.findPlanById = originals.findPlanById;
});

/**
 * Point the repository at fake rows. `calls` (when supplied) counts how
 * often the restaurant lookup ran, e.g. to prove unauthenticated requests
 * never reach the service/database layer.
 */
function stubRepository({ restaurant = null, subscription = null, plan = null, calls } = {}) {
  restaurantRepository.findRestaurantByOwnerId = async () => {
    if (calls) calls.findRestaurantByOwnerId += 1;
    return restaurant;
  };
  restaurantRepository.findSubscriptionByRestaurantId = async () => subscription;
  restaurantRepository.findPlanById = async () => plan;
}

const RESTAURANT = { id: "rest-1" };
const SUBSCRIPTION = {
  planId: "plan-1",
  status: "TRIALING",
  startsAt: new Date("2026-01-01T00:00:00.000Z"),
  endsAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
};
const PLAN = { key: "FREE_TRIAL", name: "Free Trial", priceInr: 0 };

// ── Handler invocation helper ───────────────────────────────────────────────

/**
 * Invoke the (asyncHandler-wrapped) controller with fake req/res/next and
 * resolve with `{ res, error }`: `res` populated on a success response,
 * `error` populated when the handler forwards an error via `next(err)`.
 */
function invokeHandler(req) {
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
    getMySubscriptionHandler(req, res, (err) =>
      resolve({ res, error: err ?? null }),
    );
  });
}

const authedReq = () => ({ user: { id: "user-1" } });

// ── 1. Subscription present ─────────────────────────────────────────────────

test("service: returns the subscription view when a subscription exists", async () => {
  stubRepository({ restaurant: RESTAURANT, subscription: SUBSCRIPTION, plan: PLAN });

  const view = await getMySubscription("user-1");

  assert.ok(view, "expected a subscription view, got null");
  assert.equal(view.status, "TRIALING");
  assert.equal(view.planKey, "FREE_TRIAL");
  assert.equal(view.planName, "Free Trial");
  assert.equal(view.priceInr, 0);
  assert.equal(view.startsAt, SUBSCRIPTION.startsAt.toISOString());
  assert.equal(view.endsAt, SUBSCRIPTION.endsAt.toISOString());
  assert.ok(
    view.trialDaysRemaining >= 9 && view.trialDaysRemaining <= 10,
    `expected ~10 trial days remaining, got ${view.trialDaysRemaining}`,
  );
});

test("handler: HTTP 200 with subscription data when a subscription exists", async () => {
  stubRepository({ restaurant: RESTAURANT, subscription: SUBSCRIPTION, plan: PLAN });

  const { res, error } = await invokeHandler(authedReq());

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.planKey, "FREE_TRIAL");
  assert.equal(res.body.data.status, "TRIALING");
});

// ── 2. Restaurant present, subscription absent ──────────────────────────────

test("service: returns null (does not throw) when the restaurant has no subscription", async () => {
  stubRepository({ restaurant: RESTAURANT, subscription: null });

  const view = await getMySubscription("user-1");

  assert.equal(view, null);
});

test("handler: HTTP 200 with data: null when the restaurant has no subscription", async () => {
  stubRepository({ restaurant: RESTAURANT, subscription: null });

  const { res, error } = await invokeHandler(authedReq());

  assert.equal(error, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.ok("data" in res.body, "response should carry a data field");
  assert.equal(res.body.data, null);
});

// ── 3. Restaurant absent ────────────────────────────────────────────────────

test("service: still throws 404 'Restaurant not found' when the restaurant is absent", async () => {
  stubRepository({ restaurant: null });

  await assert.rejects(getMySubscription("user-1"), (err) => {
    assert.equal(err.status, 404);
    assert.equal(err.message, "Restaurant not found");
    return true;
  });
});

test("handler: forwards the 404 when the restaurant is absent", async () => {
  stubRepository({ restaurant: null });

  const { res, error } = await invokeHandler(authedReq());

  assert.equal(res.statusCode, undefined, "no success response should be sent");
  assert.equal(error?.status, 404);
  assert.equal(error?.message, "Restaurant not found");
});

// ── 4. Unauthenticated ──────────────────────────────────────────────────────

test("handler: 401 when unauthenticated, without touching the repository", async () => {
  const calls = { findRestaurantByOwnerId: 0 };
  stubRepository({
    restaurant: RESTAURANT,
    subscription: SUBSCRIPTION,
    plan: PLAN,
    calls,
  });

  const { res, error } = await invokeHandler({}); // no req.user

  assert.equal(res.statusCode, undefined, "no success response should be sent");
  assert.equal(error?.status, 401);
  assert.equal(error?.message, "Authentication required");
  assert.equal(
    calls.findRestaurantByOwnerId,
    0,
    "unauthenticated requests must not reach the service layer",
  );
});

// ── 5. Genuine data error preserved ─────────────────────────────────────────

test("service: still throws 404 'Plan not found' when the subscription's plan is missing", async () => {
  stubRepository({
    restaurant: RESTAURANT,
    subscription: SUBSCRIPTION,
    plan: null,
  });

  await assert.rejects(getMySubscription("user-1"), (err) => {
    assert.equal(err.status, 404);
    assert.equal(err.message, "Plan not found");
    return true;
  });
});
