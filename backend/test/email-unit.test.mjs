import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Phase 10 — email service unit tests (no DB, no network):
 * Brevo HTTP is the only delivery path (SMTP variables are ignored),
 * configuration resolution, templates, and provider request handling
 * with a stubbed global fetch.
 * Run: npm run build && node --test test/email-unit.test.mjs
 */
import {
  resolveEmailConfig,
  buildOtpEmail,
  sendOtpEmail,
} from "../dist/services/email.service.js";

const base = { NODE_ENV: "test" };

test("Brevo credentials select brevo-http with configured sender/name", () => {
  const cfg = resolveEmailConfig({
    ...base,
    BREVO_API_KEY: "test-key",
    BREVO_FROM_EMAIL: "from@x.com",
    BREVO_FROM_NAME: "My Brand",
  });
  assert.equal(cfg.kind, "brevo-http");
  assert.equal(cfg.fromAddress, "from@x.com");
  assert.equal(cfg.fromName, "My Brand");
});

test("EMAIL_FROM is accepted as sender fallback; default name TableTap", () => {
  const cfg = resolveEmailConfig({ ...base, BREVO_API_KEY: "k", EMAIL_FROM: "alt@x.com" });
  assert.equal(cfg.kind, "brevo-http");
  assert.equal(cfg.fromAddress, "alt@x.com");
  assert.equal(cfg.fromName, "TableTap");
});

test("SMTP variables are completely ignored (no SMTP path exists)", () => {
  const withSmtpOnly = resolveEmailConfig({
    ...base,
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_USER: "u@x.com",
    SMTP_PASS: "p",
    EMAIL_FROM: "from@x.com",
  });
  assert.equal(withSmtpOnly.kind, "none");

  const smtpPlusBrevo = resolveEmailConfig({
    ...base,
    SMTP_HOST: "smtp-relay.brevo.com",
    BREVO_API_KEY: "k",
    BREVO_FROM_EMAIL: "from@x.com",
  });
  assert.equal(smtpPlusBrevo.kind, "brevo-http");
});

test("missing key or sender -> none (never a fake success)", () => {
  assert.equal(resolveEmailConfig({ ...base }).kind, "none");
  assert.equal(resolveEmailConfig({ ...base, BREVO_API_KEY: "k" }).kind, "none");
  assert.equal(resolveEmailConfig({ ...base, BREVO_FROM_EMAIL: "f@x.com" }).kind, "none");
});

test("templates carry the code in both parts with branding and expiry copy", () => {
  for (const kind of ["signup", "reset"]) {
    const { subject, text, html } = buildOtpEmail(kind, "482910");
    assert.match(subject, /TableTap/);
    assert.ok(text.includes("482910"), `${kind} text must include the code`);
    assert.ok(html.includes("482910"), `${kind} html must include the code`);
    assert.ok(html.includes("TableTap"), `${kind} html must carry branding`);
    assert.match(text, /5 minutes/);
    assert.match(html, /5 minutes/);
    assert.ok(!html.includes("<script"), "template must not contain scripts");
  }
});

test("sendOtpEmail posts the Brevo shape (stubbed fetch, no network)", async () => {
  const prevFetch = globalThis.fetch;
  const prevEnv = { ...process.env };
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init };
    return { ok: true, status: 201, text: async () => "" };
  };
  process.env.BREVO_API_KEY = "test-key-not-real";
  process.env.BREVO_FROM_EMAIL = "sender@test.local";
  delete process.env.SMTP_HOST;
  try {
    await sendOtpEmail("rcpt@test.local", "123456");
    assert.ok(captured, "fetch must be called");
    assert.equal(new URL(captured.url).host, "api.brevo.com");
    assert.equal(new URL(captured.url).pathname, "/v3/smtp/email");
    assert.equal(captured.init.method, "POST");
    assert.equal(captured.init.headers["api-key"], "test-key-not-real");
    const body = JSON.parse(captured.init.body);
    assert.deepEqual(body.to, [{ email: "rcpt@test.local", name: "TableTap User" }]);
    assert.deepEqual(body.sender, { email: "sender@test.local", name: "TableTap" });
    assert.match(body.subject, /TableTap signup code/);
    assert.ok(body.textContent.includes("123456"));
    assert.ok(body.htmlContent.includes("123456"));
  } finally {
    globalThis.fetch = prevFetch;
    for (const k of ["BREVO_API_KEY", "BREVO_FROM_EMAIL"]) {
      if (prevEnv[k] === undefined) delete process.env[k];
      else process.env[k] = prevEnv[k];
    }
  }
});

test("provider 401/500 and network failure reject (no fake success in production mode)", async () => {
  const prevFetch = globalThis.fetch;
  process.env.BREVO_API_KEY = "test-key-not-real";
  process.env.BREVO_FROM_EMAIL = "sender@test.local";
  try {
    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => "unauthorized" });
    await assert.rejects(() => sendOtpEmail("rcpt@test.local", "123456"), /401/);

    globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => "boom" });
    await assert.rejects(() => sendOtpEmail("rcpt@test.local", "123456"), /500/);

    globalThis.fetch = async () => { throw new Error("ECONNREFUSED-synthetic"); };
    await assert.rejects(() => sendOtpEmail("rcpt@test.local", "123456"), /ECONNREFUSED/);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("development mode swallows provider failure with a generic log (no code leaked)", async () => {
  const prevFetch = globalThis.fetch;
  const prevLog = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args.join(" "));
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  process.env.BREVO_API_KEY = "test-key-not-real";
  process.env.BREVO_FROM_EMAIL = "sender@test.local";
  try {
    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => "unauthorized" });
    const devSvc = await import(`../dist/services/email.service.js?dev=${Date.now()}`);
    await devSvc.sendOtpEmail("rcpt@test.local", "654321"); // must resolve
    const joined = logs.join("\n");
    assert.ok(!joined.includes("654321"), "dev log must never contain the OTP");
    assert.ok(!joined.includes("test-key-not-real"), "dev log must never contain the API key");
  } finally {
    globalThis.fetch = prevFetch;
    console.error = prevLog;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});
