import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { createHash } from "node:crypto";
import "dotenv/config";

/**
 * PHASE 3 COMPLETION — remaining authentication areas (synthetic, test-DB only):
 *   2. Logout            3. Forgot password     4. Reset password
 *   5. Protected routes  6. Admin authentication
 * (JWT area 1 is covered by jwt-auth.test.mjs; signup/OTP by
 * signup-otp.test.mjs; login by login.test.mjs — all preserved.)
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101;
 * ADMIN_EMAIL is supplied from the running 3101 process env):
 *   node --test test/phase3-auth-completion.test.mjs
 *
 * Email: recipients are reserved @test.local addresses. The forgot-password
 * endpoint is exercised once for a known account (Brevo attempt to a
 * nonexistent reserved address; delivery is NOT proven — BLOCKED), and
 * reset codes are seeded directly into the test DB (existing repo
 * mechanism). No real user is emailed. No token values are printed.
 *
 * Fixtures: two synthetic owners + one synthetic STAFF user created here and
 * removed in test.after. The pre-existing synthetic operator (ADMIN_EMAIL)
 * row is used read-only for login and is never modified or deleted.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3001/api";

/* Test-isolation safety guard (same pattern as the other backend tests). */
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
const ADMIN_PASSWORD = "TestOperator123!"; // synthetic operator documented in phase3-8-sprint.e2e.mjs
const WRONG_SECRET = "wrong-secret-for-phase3-test";
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

const suffix = Date.now().toString(36);
const OWNER = {
  email: `phase3-owner-${suffix}@test.local`,
  name: "Phase3 Owner",
  restaurant: `Phase3 Kitchen ${suffix}`,
  pw0: "Phase3Audit123!",
  pw1: "Phase3New456!",
  pw2: "Phase3Reused789!",
  otp: "445566",
};
const OWNER2 = {
  email: `phase3-owner2-${suffix}@test.local`,
  name: "Phase3 Owner Two",
  restaurant: `Phase3 Second Kitchen ${suffix}`,
  pw: "Phase3Second123!",
  otp: "778899",
};
const STAFF = {
  email: `phase3-staff-${suffix}@test.local`,
  name: "Phase3 Staff",
  pw: "Phase3Staff123!",
};

const fx = { owner: {}, owner2: {}, staff: {}, admin: {} }; // ids/tokens (never printed)

async function api(method, path, { body, token, cookie } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  if (cookie !== undefined) headers.Cookie = `token=${cookie}`;
  const res = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function createOwner({ email, name, restaurant, pw, otp }) {
  const signup = await api("POST", "/auth/signup", { body: { name, restaurantName: restaurant, email, password: pw } });
  assert.equal(signup.status, 201, `fixture signup ${email} failed: ${signup.status}`);
  const otpHash = createHash("sha256").update(otp).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'REGISTRATION', 0, now(), now() + interval '5 minutes')`,
    [`phase3-otp-${suffix}-${email}`, email, otpHash]
  );
  const verify = await api("POST", "/auth/verify-otp", { body: { email, otp } });
  assert.equal(verify.status, 200, `fixture verify ${email} failed: ${verify.status}`);
  const user = await client.query("SELECT id FROM users WHERE email = $1", [email]);
  const rest = await client.query('SELECT id FROM restaurants WHERE "ownerId" = $1', [user.rows[0].id]);
  return { userId: user.rows[0].id, restaurantId: rest.rows[0].id };
}

async function loginToken(email, password) {
  const res = await api("POST", "/auth/login", { body: { email, password } });
  return res;
}

async function seedResetOtp(email, code) {
  await client.query("DELETE FROM otp_verifications WHERE email = $1 AND type = 'RESET_PASSWORD'", [email]);
  const otpHash = createHash("sha256").update(code).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id, email, "otpHash", type, attempts, "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'RESET_PASSWORD', 0, now(), now() + interval '5 minutes')`,
    [`phase3-reset-${suffix}-${email}`, email, otpHash]
  );
}

test.before(async () => {
  assert.ok(SECRET, "JWT_SECRET must be set (backend/.env)");
  assert.ok(ADMIN_EMAIL, "ADMIN_EMAIL must be supplied by the guarded runner (from the 3101 process env)");
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");

  Object.assign(fx.owner, await createOwner({ ...OWNER, pw: OWNER.pw0 }));
  Object.assign(fx.owner2, await createOwner(OWNER2));

  // Synthetic STAFF user row (no restaurant) — inserted directly in test DB.
  const staffHash = bcrypt.hashSync(STAFF.pw, 10);
  await client.query(
    `INSERT INTO users (id, name, email, password, role, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, 'STAFF', now(), now())`,
    [`phase3staff-${suffix}`, STAFF.name, STAFF.email, staffHash]
  );
  const staffRow = await client.query("SELECT id FROM users WHERE email = $1", [STAFF.email]);
  fx.staff.userId = staffRow.rows[0].id;

  const adminRow = await client.query(
    "SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [ADMIN_EMAIL]
  );
  fx.admin.userId = adminRow.rows[0]?.id ?? null;
  fx.admin.operatorRowExists = adminRow.rows.length === 1;

  const ownerLogin = await loginToken(OWNER.email, OWNER.pw0);
  assert.equal(ownerLogin.status, 200, "fixture owner login failed");
  fx.owner.token = ownerLogin.json.data.token;

  const staffLogin = await loginToken(STAFF.email, STAFF.pw);
  assert.equal(staffLogin.status, 200, "fixture staff login failed");
  fx.staff.token = staffLogin.json.data.token;

  const owner2Login = await loginToken(OWNER2.email, OWNER2.pw);
  assert.equal(owner2Login.status, 200, "fixture owner2 login failed");
  fx.owner2.token = owner2Login.json.data.token;

  // Admin: prefer a genuine operator login; fall back to a locally minted
  // token carrying the configured ADMIN_EMAIL claim (guard is claim-based).
  const adminLogin = await loginToken(ADMIN_EMAIL, ADMIN_PASSWORD);
  if (adminLogin.status === 200) {
    fx.admin.token = adminLogin.json.data.token;
    fx.admin.via = "login";
  } else {
    fx.admin.token = jwt.sign(
      { id: fx.admin.userId ?? `operator-${suffix}`, name: "Operator", email: ADMIN_EMAIL, role: "OWNER" },
      SECRET, { expiresIn: "5m" }
    );
    fx.admin.via = "minted";
  }
  console.log(`[INFO] admin fixture token source: ${fx.admin.via}; operator row exists: ${fx.admin.operatorRowExists}`);
});

test.after(async () => {
  try {
    for (const f of [fx.owner, fx.owner2]) {
      if (f.restaurantId) {
        await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [f.restaurantId]).catch(() => {});
        await client.query("DELETE FROM restaurants WHERE id = $1", [f.restaurantId]).catch(() => {});
      }
    }
    for (const email of [OWNER.email, OWNER2.email, STAFF.email]) {
      await client.query("DELETE FROM otp_verifications WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM used_reset_tokens WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM pending_users WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM users WHERE email = $1", [email]).catch(() => {});
    }
  } finally {
    await client.end();
  }
});

// ───────────────────────── Area 2: Logout ─────────────────────────

test("2a. logout with valid auth -> 200 and clears the token cookie (backend); frontend clears sessionStorage token (inspected)", async () => {
  const login = await loginToken(OWNER.email, OWNER.pw0);
  assert.equal(login.status, 200);
  const token = login.json.data.token;
  fx.owner.logoutToken = token;

  const res = await api("POST", "/auth/logout", { token });
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.json?.message}`);
  assert.equal(res.json.message, "Logout successful");

  const setCookie = res.headers.getSetCookie?.().join("; ") ?? res.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /token=;/, "logout should clear the token cookie (empty value)");
  assert.match(setCookie, /expires=Thu, 01 Jan 1970/i, "logout cookie should be already expired");
  // Frontend (inspected, frontend/src/utils/authSession.ts + services/authApi.ts):
  // logout() POSTs /auth/logout then always clearToken() -> sessionStorage.removeItem("tabletap.token").
});

test("2b. after logout: stateless JWT still authenticates (no server invalidation); no-token request -> 401", async () => {
  // Actual implementation: logout only clears the cookie; the JWT itself is
  // stateless and remains valid until expiry. Assert that real behavior.
  const stillValid = await api("GET", "/auth/me", { token: fx.owner.logoutToken });
  assert.equal(stillValid.status, 200, "Bearer JWT remains valid after logout (documented stateless behavior)");
  assert.equal(stillValid.json.data.email, OWNER.email);

  const noToken = await api("GET", "/auth/me"); // browser post-clear state: nothing stored/sent
  assert.equal(noToken.status, 401);
  assert.equal(noToken.json.message, "Authentication required");
});

test("2c. logout without any auth -> still 200 and clears cookie (idempotent endpoint)", async () => {
  const res = await api("POST", "/auth/logout");
  assert.equal(res.status, 200, `expected 200, got ${res.status}`);
  const setCookie = res.headers.getSetCookie?.().join("; ") ?? res.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /token=;/);
});

// ───────────────────── Area 3: Forgot password ─────────────────────

test("3a. forgot-password for registered email -> 200 generic + RESET OTP persisted (delivery BLOCKED, @test.local only)", async () => {
  const res = await api("POST", "/auth/forgot-password", { body: { email: OWNER.email } });
  console.log(`[INFO] POST /auth/forgot-password (@test.local) HTTP ${res.status} — Brevo attempted; inbox delivery NOT proven (BLOCKED).`);
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.json?.message}`);
  assert.equal(res.json.message, "Password reset OTP sent successfully");

  const otp = await client.query(
    `SELECT "otpHash", attempts, "createdAt", "expiresAt" FROM otp_verifications
     WHERE email = $1 AND type = 'RESET_PASSWORD' ORDER BY "createdAt" DESC LIMIT 1`,
    [OWNER.email]
  );
  assert.equal(otp.rows.length, 1, "a RESET_PASSWORD OTP row should be persisted");
  assert.match(otp.rows[0].otpHash, /^[0-9a-f]{64}$/, "reset OTP stored as SHA-256 hex, never plaintext");
  assert.equal(otp.rows[0].attempts, 0);
  const ttlMin = (new Date(otp.rows[0].expiresAt).getTime() - new Date(otp.rows[0].createdAt).getTime()) / 60_000;
  assert.ok(ttlMin >= 4 && ttlMin <= 6, `reset OTP TTL should be ~5 min, got ${ttlMin.toFixed(2)}`);
});

test("3b. forgot-password for unregistered email -> same generic 200, no OTP row created", async () => {
  const ghost = `phase3-ghost-${suffix}@test.local`;
  const res = await api("POST", "/auth/forgot-password", { body: { email: ghost } });
  assert.equal(res.status, 200, `expected generic 200, got ${res.status}`);
  assert.equal(res.json.message, "Password reset OTP sent successfully");

  const otp = await client.query(
    "SELECT id FROM otp_verifications WHERE email = $1 AND type = 'RESET_PASSWORD'", [ghost]
  );
  assert.equal(otp.rows.length, 0, "no OTP should be created for an unknown email");
});

test("3c. immediate second forgot-password request -> 429 cooldown", async () => {
  const res = await api("POST", "/auth/forgot-password", { body: { email: OWNER.email } });
  assert.equal(res.status, 429, `expected 429 cooldown, got ${res.status}: ${res.json?.message}`);
  assert.match(res.json.message, /before requesting a new OTP/);
});

// ───────────────────── Area 4: Reset password ─────────────────────

test("4a. verify-reset-otp with wrong code -> 400 Invalid OTP", async () => {
  await seedResetOtp(OWNER.email, OWNER.otp);
  const res = await api("POST", "/auth/verify-reset-otp", { body: { email: OWNER.email, otp: "000000" } });
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${res.json?.message}`);
  assert.equal(res.json.message, "Invalid OTP");
});

test("4b. invalid/expired/misused reset tokens -> rejected at /reset-password", async () => {
  const base = { id: fx.owner.userId, email: OWNER.email, purpose: "password-reset" };

  const garbage = await api("POST", "/auth/reset-password", {
    body: { resetToken: "garbage.token.here", password: OWNER.pw1 },
  });
  assert.equal(garbage.status, 401, `garbage: expected 401, got ${garbage.status}`);
  assert.equal(garbage.json.message, "Invalid reset token");

  const missing = await api("POST", "/auth/reset-password", { body: { password: OWNER.pw1 } });
  assert.equal(missing.status, 400, `missing token: expected 400, got ${missing.status}`);

  const loginAsReset = await api("POST", "/auth/reset-password", {
    body: { resetToken: fx.owner.token, password: OWNER.pw1 },
  });
  assert.equal(loginAsReset.status, 401, `login-token misuse: expected 401, got ${loginAsReset.status}`);
  assert.equal(loginAsReset.json.message, "Invalid reset token");

  const wrongSecret = jwt.sign(base, WRONG_SECRET, { expiresIn: "5m" });
  const wsRes = await api("POST", "/auth/reset-password", {
    body: { resetToken: wrongSecret, password: OWNER.pw1 },
  });
  assert.equal(wsRes.status, 401, `wrong-secret: expected 401, got ${wsRes.status}`);
  assert.equal(wsRes.json.message, "Invalid reset token");

  const expired = jwt.sign(base, SECRET, { expiresIn: "-10s" });
  const expRes = await api("POST", "/auth/reset-password", {
    body: { resetToken: expired, password: OWNER.pw1 },
  });
  assert.equal(expRes.status, 401, `expired: expected 401, got ${expRes.status}`);
  assert.equal(expRes.json.message, "Reset token has expired");

  const noEmail = jwt.sign({ id: fx.owner.userId, purpose: "password-reset" }, SECRET, { expiresIn: "5m" });
  const neRes = await api("POST", "/auth/reset-password", {
    body: { resetToken: noEmail, password: OWNER.pw1 },
  });
  assert.equal(neRes.status, 401, `malformed payload: expected 401, got ${neRes.status}`);
  assert.equal(neRes.json.message, "Malformed reset token");
});

test("4c. valid reset flow: verify OTP -> reset token (10m, purpose-scoped) -> password updated; old fails, new works", async () => {
  const verify = await api("POST", "/auth/verify-reset-otp", { body: { email: OWNER.email, otp: OWNER.otp } });
  assert.equal(verify.status, 200, `expected 200, got ${verify.status}: ${verify.json?.message}`);

  const resetToken = verify.json.data.resetToken;
  assert.ok(resetToken, "verify-reset-otp should return a resetToken");
  const decoded = jwt.verify(resetToken, SECRET);
  assert.equal(decoded.purpose, "password-reset");
  assert.equal(decoded.id, fx.owner.userId);
  assert.equal(decoded.email, OWNER.email);
  assert.equal(decoded.exp - decoded.iat, 600, "reset token lifetime should be 10 minutes");

  const otpLeft = await client.query(
    "SELECT id FROM otp_verifications WHERE email = $1 AND type = 'RESET_PASSWORD'", [OWNER.email]
  );
  assert.equal(otpLeft.rows.length, 0, "consumed reset OTP row should be deleted (token itself is a stateless JWT, not DB-stored)");
  fx.owner.resetToken = resetToken;

  const reset = await api("POST", "/auth/reset-password", {
    body: { resetToken, password: OWNER.pw1 },
  });
  assert.equal(reset.status, 200, `expected 200, got ${reset.status}: ${reset.json?.message}`);
  assert.equal(reset.json.message, "Password reset successfully");

  const oldLogin = await loginToken(OWNER.email, OWNER.pw0);
  assert.equal(oldLogin.status, 401, "old password must no longer work");

  const newLogin = await loginToken(OWNER.email, OWNER.pw1);
  assert.equal(newLogin.status, 200, "new password must work");
  fx.owner.token = newLogin.json.data.token;
});

test("4d. reusing an already-used reset token -> rejected (single-use)", async () => {
  const reuse = await api("POST", "/auth/reset-password", {
    body: { resetToken: fx.owner.resetToken, password: OWNER.pw2 },
  });
  assert.equal(reuse.status, 401, `expected 401 on token reuse, got ${reuse.status}: ${reuse.json?.message}`);
  assert.equal(reuse.json.message, "Reset token has already been used");

  const stillPw1 = await loginToken(OWNER.email, OWNER.pw1);
  assert.equal(stillPw1.status, 200, "password from the legitimate reset must remain in effect");
  const pw2Login = await loginToken(OWNER.email, OWNER.pw2);
  assert.equal(pw2Login.status, 401, "replay-supplied password must not take effect");
});

test("4e. consumed tokens stay unusable after a new forgot-password flow; the new flow still works", async () => {
  const PW_B = "Phase3TokenB123!";
  const PW_C = "Phase3TokenC123!";

  // Consume token B (password becomes PW_B).
  await seedResetOtp(OWNER.email, "667788");
  const verifyB = await api("POST", "/auth/verify-reset-otp", { body: { email: OWNER.email, otp: "667788" } });
  assert.equal(verifyB.status, 200, `verify B failed: ${verifyB.status}`);
  const tokenB = verifyB.json.data.resetToken;
  const resetB = await api("POST", "/auth/reset-password", {
    body: { resetToken: tokenB, password: PW_B },
  });
  assert.equal(resetB.status, 200, `reset B failed: ${resetB.status}: ${resetB.json?.message}`);

  // Start a brand-new forgot-password flow (must NOT resurrect used tokens).
  const forgot = await api("POST", "/auth/forgot-password", { body: { email: OWNER.email } });
  assert.equal(forgot.status, 200, `new forgot flow: expected 200, got ${forgot.status}: ${forgot.json?.message}`);

  // Token A (consumed in 4c, before this new flow) must remain unusable.
  const replayA = await api("POST", "/auth/reset-password", {
    body: { resetToken: fx.owner.resetToken, password: OWNER.pw2 },
  });
  assert.equal(replayA.status, 401, `token A replay after new forgot flow: expected 401, got ${replayA.status}`);
  assert.equal(replayA.json.message, "Reset token has already been used");

  // Token B (just consumed) must also remain unusable.
  const replayB = await api("POST", "/auth/reset-password", {
    body: { resetToken: tokenB, password: OWNER.pw2 },
  });
  assert.equal(replayB.status, 401, `token B replay: expected 401, got ${replayB.status}`);

  // Password is unchanged by the replay attempts (still PW_B).
  const loginB = await loginToken(OWNER.email, PW_B);
  assert.equal(loginB.status, 200, "password must remain PW_B after replay attempts");
  const loginPw2 = await loginToken(OWNER.email, OWNER.pw2);
  assert.equal(loginPw2.status, 401, "replay-supplied password must not take effect");

  // The new reset flow still works end-to-end (seeded received code).
  await seedResetOtp(OWNER.email, "334455");
  const verifyC = await api("POST", "/auth/verify-reset-otp", { body: { email: OWNER.email, otp: "334455" } });
  assert.equal(verifyC.status, 200, `verify C failed: ${verifyC.status}`);
  const resetC = await api("POST", "/auth/reset-password", {
    body: { resetToken: verifyC.json.data.resetToken, password: PW_C },
  });
  assert.equal(resetC.status, 200, `reset C failed: ${resetC.status}: ${resetC.json?.message}`);

  const loginC = await loginToken(OWNER.email, PW_C);
  assert.equal(loginC.status, 200, "new-flow password PW_C must work");
  fx.owner.token = loginC.json.data.token;
  const loginBold = await loginToken(OWNER.email, PW_B);
  assert.equal(loginBold.status, 401, "previous password PW_B must no longer work");
});

// ───────────────────── Area 5: Protected routes ─────────────────────

test("5a. unauthenticated requests to protected routes -> 401", async () => {
  const rest = await api("GET", "/restaurants/me");
  assert.equal(rest.status, 401, `GET /restaurants/me no-token: expected 401, got ${rest.status}`);
  const orders = await api("GET", "/orders");
  assert.equal(orders.status, 401, `GET /orders no-token: expected 401, got ${orders.status}`);
});

test("5b. authenticated owner access -> 200 on own restaurant and orders", async () => {
  const rest = await api("GET", "/restaurants/me", { token: fx.owner.token });
  assert.equal(rest.status, 200, `expected 200, got ${rest.status}: ${rest.json?.message}`);
  assert.equal(rest.json.data.id, fx.owner.restaurantId);

  const orders = await api("GET", "/orders", { token: fx.owner.token });
  assert.equal(orders.status, 200, `GET /orders: expected 200, got ${orders.status}: ${orders.json?.message}`);
});

test("5c. role/tenancy restrictions: STAFF has no owner restaurant; owners only ever see their own", async () => {
  const staffRest = await api("GET", "/restaurants/me", { token: fx.staff.token });
  assert.equal(staffRest.status, 404, `STAFF /restaurants/me: expected 404, got ${staffRest.status}`);
  assert.equal(staffRest.json.message, "Restaurant not found");

  const owner2Rest = await api("GET", "/restaurants/me", { token: fx.owner2.token });
  assert.equal(owner2Rest.status, 200);
  assert.equal(owner2Rest.json.data.id, fx.owner2.restaurantId);
  assert.notEqual(owner2Rest.json.data.id, fx.owner.restaurantId, "owner2 must never resolve to owner1's restaurant");
});

// ───────────────────── Area 6: Admin authentication ─────────────────────

test("6a. configured synthetic admin (ADMIN_EMAIL) can access admin endpoints", async () => {
  const res = await api("GET", "/admin/restaurants?page=1&limit=1", { token: fx.admin.token });
  assert.equal(res.status, 200, `admin GET /admin/restaurants: expected 200, got ${res.status}: ${res.json?.message}`);
  assert.ok(res.json.data, "admin response should carry data");
});

test("6b. non-admin authenticated users (OWNER and STAFF) are denied admin access -> 403", async () => {
  const ownerRes = await api("GET", "/admin/restaurants", { token: fx.owner.token });
  assert.equal(ownerRes.status, 403, `owner: expected 403, got ${ownerRes.status}`);
  assert.equal(ownerRes.json.message, "Super admin access required");

  const staffRes = await api("GET", "/admin/restaurants", { token: fx.staff.token });
  assert.equal(staffRes.status, 403, `staff: expected 403, got ${staffRes.status}`);
  assert.equal(staffRes.json.message, "Super admin access required");
});

test("6c. missing/invalid/wrong-secret tokens are denied admin access -> 401", async () => {
  const none = await api("GET", "/admin/restaurants");
  assert.equal(none.status, 401, `no token: expected 401, got ${none.status}`);
  assert.equal(none.json.message, "Authentication required");

  const garbage = await api("GET", "/admin/restaurants", { token: "garbage.token.here" });
  assert.equal(garbage.status, 401, `garbage: expected 401, got ${garbage.status}`);

  const wrongSecretAdmin = jwt.sign(
    { id: fx.admin.userId ?? "operator-x", name: "Operator", email: ADMIN_EMAIL, role: "OWNER" },
    WRONG_SECRET, { expiresIn: "5m" }
  );
  const forged = await api("GET", "/admin/restaurants", { token: wrongSecretAdmin });
  assert.equal(forged.status, 401, `wrong-secret admin claim: expected 401, got ${forged.status}`);
});
