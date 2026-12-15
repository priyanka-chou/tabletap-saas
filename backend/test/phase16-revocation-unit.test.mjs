import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";

/**
 * PHASE 16 — mocked unit tests for JWT session revocation (tokenVersion):
 *   - matching `tv` passes; mismatched `tv` → 401
 *   - missing `tv` (pre-Phase-16 tokens) treated as version 1:
 *     passes while the DB version is 1, rejected once bumped past 1
 *   - deleted user → 401 (previously valid until token expiry)
 *   - login embeds the current tokenVersion as `tv`
 *   - socket verifier extracts `tv`
 * Prisma delegates are stubbed in-memory — no database required.
 *
 * Run: npm run build && node --test test/phase16-revocation-unit.test.mjs
 */

const { prisma } = await import("../dist/config/prisma.js");
const { authenticate } = await import("../dist/middlewares/authenticate.js");
const { loginUser } = await import("../dist/services/auth.service.js");
const { verifySocketToken, disconnectUserSockets } = await import("../dist/socket.js");

const SECRET = "phase16-unit-secret";
process.env.JWT_SECRET = SECRET;

const originals = {
  userFindUnique: prisma.user.findUnique,
  restaurantFindUnique: prisma.restaurant.findUnique,
  subscriptionFindUnique: prisma.subscription.findUnique,
};

afterEach(() => {
  prisma.user.findUnique = originals.userFindUnique;
  prisma.restaurant.findUnique = originals.restaurantFindUnique;
  prisma.subscription.findUnique = originals.subscriptionFindUnique;
});

function stubAuthSurface({ dbUser }) {
  prisma.user.findUnique = async () => dbUser;
  prisma.restaurant.findUnique = async () => ({ id: "rest-1", status: "Active" });
  prisma.subscription.findUnique = async () => null; // no expiry gate hit
}

function reqWith(token) {
  return {
    headers: { authorization: `Bearer ${token}` },
    cookies: {},
    path: "/api/orders",
  };
}

function sign(claims, expiresIn = "5m") {
  return jwt.sign(claims, SECRET, { expiresIn });
}

async function runAuth(token) {
  let nextCalled = false;
  await authenticate(reqWith(token), {}, () => { nextCalled = true; });
  return nextCalled;
}

const baseUser = { id: "user-1", email: "owner@test.local", tokenVersion: 1 };

test("revocation: matching tv passes authentication", async () => {
  stubAuthSurface({ dbUser: { ...baseUser, tokenVersion: 3 } });
  const token = sign({ id: "user-1", name: "O", email: "owner@test.local", role: "OWNER", tv: 3 });
  assert.equal(await runAuth(token), true);
});

test("revocation: mismatched tv is rejected 401", async () => {
  stubAuthSurface({ dbUser: { ...baseUser, tokenVersion: 3 } });
  const stale = sign({ id: "user-1", name: "O", email: "owner@test.local", role: "OWNER", tv: 2 });
  await assert.rejects(runAuth(stale), (err) => err.status === 401);
});

test("revocation: missing tv treated as v1 — passes at v1, rejected after bump", async () => {
  const legacy = sign({ id: "user-1", name: "O", email: "owner@test.local", role: "OWNER" });
  stubAuthSurface({ dbUser: { ...baseUser, tokenVersion: 1 } });
  assert.equal(await runAuth(legacy), true, "pre-Phase-16 token under compat bridge");

  stubAuthSurface({ dbUser: { ...baseUser, tokenVersion: 2 } });
  await assert.rejects(runAuth(legacy), (err) => err.status === 401);
});

test("revocation: deleted user is rejected 401", async () => {
  stubAuthSurface({ dbUser: null });
  const token = sign({ id: "ghost", name: "G", email: "g@test.local", role: "OWNER", tv: 1 });
  await assert.rejects(runAuth(token), (err) => err.status === 401);
});

test("login: issued token embeds the current tokenVersion", async () => {
  const passwordHash = await bcrypt.hash("password123", 10);
  prisma.user.findUnique = async () => ({
    id: "user-9",
    name: "Owner Nine",
    email: "nine@test.local",
    password: passwordHash,
    role: "OWNER",
    tokenVersion: 7,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  prisma.restaurant.findUnique = async () => ({ id: "rest-9", status: "Active" });

  const { token } = await loginUser({ email: "nine@test.local", password: "password123" });
  const decoded = jwt.decode(token);
  assert.equal(decoded.tv, 7);
});

test("socket verifier: extracts tv claim when present, undefined when absent", () => {
  const withTv = sign({ id: "user-1", email: "owner@test.local", role: "OWNER", tv: 4 });
  assert.equal(verifySocketToken(withTv)?.tv, 4);
  const legacy = sign({ id: "user-1", email: "owner@test.local", role: "OWNER" });
  assert.equal(verifySocketToken(legacy)?.tv, undefined);
});

test("disconnectUserSockets is a safe no-op before server init", () => {
  assert.doesNotThrow(() => disconnectUserSockets("user-1"));
});
