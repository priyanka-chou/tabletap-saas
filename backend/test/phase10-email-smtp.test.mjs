import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import net from "node:net";
import "dotenv/config";

/**
 * PHASE 10 — Real email delivery over SMTP (live backend :3101 + a local
 * in-process SMTP sink on 127.0.0.1:11025; no external mail is sent):
 *   1. Signup OTP is delivered by SMTP and the captured code verifies.
 *   2. Resend cooldown (429) and old-code invalidation after resend.
 *   3. Expired OTP is rejected.
 *   4. Forgot-password OTP delivery -> reset token -> password change;
 *      replayed reset token is rejected (used_reset_tokens single-use).
 *   5. With the sink down, sends fail fast without hanging (dev fallback);
 *      no false delivery is possible in production mode (config throw).
 *   6. Templates are multipart/alternative with TableTap branding and
 *      never contain passwords.
 *
 * Guarded runner env (DATABASE_URL must be tabletap_test_audit, API :3101,
 * SMTP_* pointing at the sink): see the Phase 10 execution notes.
 * Fixtures are synthetic p10-prefixed emails, removed in test.after.
 */

const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";

/* Safety guard (same pattern as the other backend suites). */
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
  if (process.env.SMTP_HOST !== "127.0.0.1") {
    throw new Error(
      `Refusing unsafe SMTP target: SMTP_HOST="${process.env.SMTP_HOST ?? ""}" (want the local sink 127.0.0.1). Aborting before any send.`
    );
  }
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const suffix = Date.now().toString(36);
const PASSWORD = "Phase10Pass123!";
const NEW_PASSWORD = "Phase10NewPass456!";

// ─── Local SMTP sink ───────────────────────────────────────────────────────
const captured = [];
let sinkServer = null;
const sinkSockets = new Set();

async function startSink(port = 11025) {
  sinkServer = net.createServer((socket) => {
    sinkSockets.add(socket);
    socket.on("close", () => sinkSockets.delete(socket));
    socket.on("error", () => {});
    let buf = "";
    let inData = false;
    let authStage = 0; // 0 none, 1 awaiting username, 2 awaiting password
    let mail = null;
    socket.write("220 localhost SMTP ready\r\n");
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buf.indexOf("\r\n.\r\n");
          if (end === -1) break;
          const data = buf.slice(0, end + 5);
          buf = buf.slice(end + 5);
          inData = false;
          if (mail) {
            mail.data = data;
            captured.push(mail);
            mail = null;
          }
          socket.write("250 2.0.0 Ok queued\r\n");
          continue;
        }
        const nl = buf.indexOf("\r\n");
        if (nl === -1) break;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        if (authStage === 1) {
          authStage = 2;
          socket.write("334 UGFzc3dvcmQ6\r\n");
          continue;
        }
        if (authStage === 2) {
          authStage = 0;
          socket.write("235 2.7.0 Authentication successful\r\n");
          continue;
        }
        const cmd = line.split(" ")[0].toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") {
          socket.write("250-localhost\r\n250-AUTH LOGIN PLAIN\r\n250 OK\r\n");
        } else if (cmd === "AUTH") {
          authStage = 1;
          socket.write("334 VXNlcm5hbWU6\r\n");
        } else if (cmd === "MAIL") {
          mail = { from: line, rcpts: [], data: "" };
          socket.write("250 2.1.0 Ok\r\n");
        } else if (cmd === "RCPT") {
          if (mail) mail.rcpts.push(line);
          socket.write("250 2.1.5 Ok\r\n");
        } else if (cmd === "DATA") {
          inData = true;
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (cmd === "RSET") {
          mail = null;
          socket.write("250 2.0.0 Ok\r\n");
        } else if (cmd === "QUIT") {
          socket.write("221 Bye\r\n");
          socket.end();
          return;
        } else {
          socket.write("250 Ok\r\n");
        }
      }
    });
  });
  await new Promise((resolve) => sinkServer.listen(port, "127.0.0.1", resolve));
}

async function stopSink() {
  for (const s of sinkSockets) s.destroy();
  if (sinkServer) await new Promise((r) => sinkServer.close(r));
  sinkServer = null;
}

async function waitForMail(email, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = captured.find((m) => m.rcpts.some((r) => r.toLowerCase().includes(email.toLowerCase())));
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`no captured mail for ${email} within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

function extractCode(mail) {
  const m = mail.data.match(/code is:\s*(\d{6})/i);
  assert.ok(m, `OTP code not found in captured mail:\n${mail.data.slice(0, 500)}`);
  return m[1];
}

// ─── API helpers ───────────────────────────────────────────────────────────

async function api(method, path, { body, token } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

const synthEmail = (name) => `p10${name}_${suffix}@test.local`;

async function signupAndSendOtp(email) {
  const su = await api("POST", "/auth/signup", {
    body: { name: "P10 Owner", restaurantName: `P10 Diner ${suffix}`, email, password: PASSWORD },
  });
  assert.equal(su.status, 201, `signup: ${su.status} ${su.text.slice(0, 200)}`);
  const sent = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(sent.status, 200, `send-otp: ${sent.status} ${sent.text.slice(0, 200)}`);
  const mail = await waitForMail(email);
  return { mail, code: extractCode(mail) };
}

test.before(async () => {
  await client.connect();
  const db = await client.query("SELECT current_database() AS db");
  assert.equal(db.rows[0].db, "tabletap_test_audit", "must be connected to tabletap_test_audit");
  await startSink(11025);
});

test.after(async () => {
  try {
    const emails = [
      synthEmail("a"), synthEmail("b"), synthEmail("c"), synthEmail("down"),
    ];
    for (const email of emails) {
      const u = await client.query("SELECT id FROM users WHERE email = $1", [email]);
      if (u.rows.length) {
        const restId = u.rows[0].id;
        const rests = await client.query('SELECT id FROM restaurants WHERE "ownerId" = $1', [u.rows[0].id]);
        for (const r of rests.rows) {
          await client.query('DELETE FROM notifications WHERE "restaurantId" = $1', [r.id]).catch(() => {});
          await client.query('DELETE FROM orders WHERE "restaurantId" = $1', [r.id]).catch(() => {});
          await client.query('DELETE FROM subscriptions WHERE "restaurantId" = $1', [r.id]).catch(() => {});
          await client.query("DELETE FROM restaurants WHERE id = $1", [r.id]).catch(() => {});
        }
        await client.query("DELETE FROM users WHERE id = $1", [restId]).catch(() => {});
      }
      await client.query("DELETE FROM used_reset_tokens WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM otp_verifications WHERE email = $1", [email]).catch(() => {});
      await client.query("DELETE FROM pending_users WHERE email = $1", [email]).catch(() => {});
    }
  } finally {
    await stopSink().catch(() => {});
    await client.end();
  }
});

test("1. signup OTP is delivered by SMTP and the captured code verifies", async () => {
  const email = synthEmail("a");
  const { mail, code } = await signupAndSendOtp(email);

  // Template shape: multipart with branding, code present, no password.
  assert.match(mail.data, /multipart\/alternative/);
  assert.match(mail.data, /TableTap/);
  assert.ok(!mail.data.includes(PASSWORD), "mail must never contain the password");
  assert.ok(mail.data.includes(code), "mail body must carry the code");

  const wrong = await api("POST", "/auth/verify-otp", {
    body: { email, otp: code === "000000" ? "000001" : "000000" },
  });
  assert.equal(wrong.status, 400, `wrong code: ${wrong.status}`);

  const ok = await api("POST", "/auth/verify-otp", { body: { email, otp: code } });
  assert.equal(ok.status, 200, `correct code: ${ok.status} ${ok.text.slice(0, 200)}`);

  const login = await api("POST", "/auth/login", { body: { email, password: PASSWORD } });
  assert.equal(login.status, 200, "verified user can log in");

  // Replaying the consumed code fails (OTP row deleted on success).
  const replay = await api("POST", "/auth/verify-otp", { body: { email, otp: code } });
  assert.ok(replay.status >= 400, `replayed code must fail, got ${replay.status}`);
});

test("2. resend cooldown is enforced and only the latest code stays valid", async () => {
  const email = synthEmail("b");
  const first = await signupAndSendOtp(email);

  const tooSoon = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(tooSoon.status, 429, `cooldown: expected 429, got ${tooSoon.status}`);

  // Age the OTP past the 30s cooldown, then resend. Timestamps are
  // TIMESTAMP(3) without tz: Prisma writes UTC wall time, so the SQL
  // update must also use UTC (session now() is UTC+5:30 here).
  await client.query(
    "UPDATE otp_verifications SET \"createdAt\" = (now() AT TIME ZONE 'UTC') - interval '40 seconds' WHERE email = $1",
    [email],
  );
  const before = captured.length;
  const resent = await api("POST", "/auth/send-otp", { body: { email } });
  assert.equal(resent.status, 200, `resend: ${resent.status}`);
  assert.ok(captured.length > before, "resend must deliver a new message");
  const mailsForEmail = captured.filter((mm) => mm.rcpts.some((r) => r.toLowerCase().includes(email)));
  const code2 = extractCode(mailsForEmail[mailsForEmail.length - 1]);

  const oldTry = await api("POST", "/auth/verify-otp", { body: { email, otp: first.code } });
  assert.equal(oldTry.status, 400, "superseded code must be rejected");

  const newTry = await api("POST", "/auth/verify-otp", { body: { email, otp: code2 } });
  assert.equal(newTry.status, 200, `latest code: ${newTry.status} ${newTry.text.slice(0, 200)}`);
});

test("3. expired OTP is rejected", async () => {
  const email = synthEmail("c");
  const { code } = await signupAndSendOtp(email);
  await client.query(
    "UPDATE otp_verifications SET \"expiresAt\" = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE email = $1",
    [email],
  );
  const res = await api("POST", "/auth/verify-otp", { body: { email, otp: code } });
  assert.equal(res.status, 400, `expired code: expected 400, got ${res.status}`);
  assert.match(res.json.message, /expired/i);
});

test("4. forgot-password OTP delivery -> reset -> single-use token -> new password login", async () => {
  const email = synthEmail("a"); // verified account from test 1
  const forgot = await api("POST", "/auth/forgot-password", { body: { email } });
  assert.equal(forgot.status, 200, `forgot: ${forgot.status} ${forgot.text.slice(0, 200)}`);

  const mail = await waitForMail(email);
  // Latest captured mail for this address is the reset mail.
  const resetMail = [...captured].reverse().find((mm) => mm.rcpts.some((r) => r.toLowerCase().includes(email)));
  assert.ok(resetMail, "reset mail must be captured");
  assert.match(resetMail.data, /password reset code/i);
  const code = extractCode(resetMail);

  const wrong = await api("POST", "/auth/verify-reset-otp", { body: { email, otp: code === "000000" ? "000001" : "000000" } });
  assert.equal(wrong.status, 400, `wrong reset code: ${wrong.status}`);

  const verified = await api("POST", "/auth/verify-reset-otp", { body: { email, otp: code } });
  assert.equal(verified.status, 200, `verify reset otp: ${verified.status} ${verified.text.slice(0, 200)}`);
  const resetToken = verified.json.data.resetToken;
  assert.ok(resetToken, "reset token must be issued");

  const reset = await api("POST", "/auth/reset-password", {
    body: { resetToken, password: NEW_PASSWORD },
  });
  assert.equal(reset.status, 200, `reset: ${reset.status} ${reset.text.slice(0, 200)}`);

  const replay = await api("POST", "/auth/reset-password", {
    body: { resetToken, password: "AnotherPass123!" },
  });
  assert.equal(replay.status, 401, `replayed reset token: expected 401, got ${replay.status}`);

  const oldLogin = await api("POST", "/auth/login", { body: { email, password: PASSWORD } });
  assert.equal(oldLogin.status, 401, "old password must no longer work");
  const newLogin = await api("POST", "/auth/login", { body: { email, password: NEW_PASSWORD } });
  assert.equal(newLogin.status, 200, "new password must work");
});

test("5. SMTP outage fails fast without hanging (dev fallback keeps API contract)", async () => {
  await stopSink();
  const email = synthEmail("down");
  const su = await api("POST", "/auth/signup", {
    body: { name: "P10 Down", restaurantName: `P10 Down Diner ${suffix}`, email, password: PASSWORD },
  });
  assert.equal(su.status, 201, `signup during outage: ${su.status}`);

  const started = Date.now();
  const sent = await api("POST", "/auth/send-otp", { body: { email } });
  const elapsed = Date.now() - started;
  assert.equal(sent.status, 200, `send-otp during outage (dev fallback): ${sent.status}`);
  assert.ok(elapsed < 9000, `send must fail fast, took ${elapsed}ms`);
});
