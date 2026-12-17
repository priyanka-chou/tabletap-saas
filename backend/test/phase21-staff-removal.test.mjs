import { test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { io as socketIo } from "socket.io-client";
import "dotenv/config";

/**
 * PHASE 21 - Staff feature removal (live isolated stack :3101):
 *   - the staff management API (/api/staff) and staff login
 *     (/api/auth/staff/login) no longer exist (404).
 *   - a legacy staff-shaped JWT (kind/staffRole claims) is rejected with
 *     401 on REST and "unauthorized" on the Socket.IO handshake, because the
 *     staff principal branch is gone and its Staff id never resolves to a
 *     User row.
 *
 * Guarded runner env: API must be the isolated :3101 backend. No database
 * fixtures are created or modified by this suite.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const SOCKET_HOST = process.env.SOCKET_HOST ?? "http://localhost:3101";
const SECRET = process.env.JWT_SECRET;

if (!API.includes(":3101")) {
  throw new Error(`Refusing unsafe test target: API="${API}" (want port 3101).`);
}
if (!SECRET) {
  throw new Error("JWT_SECRET must be set (backend/.env).");
}

/** Legacy staff token: Staff id (not a User id) + explicit staff claims. */
function legacyStaffToken() {
  return jwt.sign(
    {
      id: `legacy-staff-${Date.now()}`,
      name: "Legacy Staff",
      email: "legacy-staff@test.local",
      role: "STAFF",
      kind: "staff",
      staffRole: "MANAGER",
      restaurantId: "legacy-restaurant",
      tv: 1,
    },
    SECRET,
    { expiresIn: "5m" },
  );
}

test("staff REST endpoints are gone (404)", async () => {
  const login = await fetch(`${API}/auth/staff/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      restaurantSlug: "any",
      email: "any@test.local",
      password: "whatever123",
    }),
  });
  assert.equal(login.status, 404, "POST /auth/staff/login must no longer exist");

  const list = await fetch(`${API}/staff`);
  assert.equal(list.status, 404, "GET /api/staff must no longer exist");
});

test("legacy staff-shaped JWT is rejected on REST (401)", async () => {
  const res = await fetch(`${API}/restaurants/me`, {
    headers: { Authorization: `Bearer ${legacyStaffToken()}` },
  });
  assert.equal(res.status, 401, "staff-shaped token must not authenticate");
  const body = await res.json().catch(() => ({}));
  assert.match(body?.message ?? "", /authentication|invalid/i);
});

test("legacy staff-shaped JWT is rejected on Socket.IO", async () => {
  const token = legacyStaffToken();
  const socket = socketIo(SOCKET_HOST, {
    auth: { token },
    transports: ["websocket"],
    reconnection: false,
    timeout: 5000,
  });

  const outcome = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), 5000);
    socket.on("connect", () => {
      clearTimeout(timer);
      resolve("connected");
      socket.close();
    });
    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      resolve(err?.message ?? "error");
      socket.close();
    });
  });

  assert.notEqual(outcome, "connected", "staff-shaped token must not connect");
  assert.equal(outcome, "unauthorized");
});
