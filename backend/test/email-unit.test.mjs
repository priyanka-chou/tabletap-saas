import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Phase 10 — email service unit tests (no DB, no network):
 * configuration resolution precedence (SMTP > Brevo HTTP > none),
 * secure/port defaults, and HTML/text template shape.
 * Run: npm run build && node --test test/email-unit.test.mjs
 */
import { resolveEmailConfig, buildOtpEmail } from "../dist/services/email.service.js";

const base = { NODE_ENV: "test" };

test("SMTP host wins over Brevo HTTP credentials", () => {
  const cfg = resolveEmailConfig({
    ...base,
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_USER: "u@x.com",
    SMTP_PASS: "p",
    EMAIL_FROM: "from@x.com",
    BREVO_API_KEY: "key",
    BREVO_FROM_EMAIL: "brevo@x.com",
  });
  assert.equal(cfg.kind, "smtp");
  assert.equal(cfg.smtp.host, "smtp.gmail.com");
  assert.equal(cfg.smtp.port, 465);
  assert.equal(cfg.smtp.secure, true);
  assert.equal(cfg.smtp.fromAddress, "from@x.com");
  assert.equal(cfg.smtp.fromName, "TableTap");
});

test("Brevo SMTP relay shape: port 587 defaults secure=false", () => {
  const cfg = resolveEmailConfig({
    ...base,
    SMTP_HOST: "smtp-relay.brevo.com",
    SMTP_USER: "login@brevo.com",
    SMTP_PASS: "key",
    EMAIL_FROM: "noreply@app.com",
  });
  assert.equal(cfg.kind, "smtp");
  assert.equal(cfg.smtp.port, 587);
  assert.equal(cfg.smtp.secure, false);
});

test("SMTP_SECURE explicit values override port inference", () => {
  const on587 = resolveEmailConfig({ ...base, SMTP_HOST: "h", SMTP_PORT: "587", SMTP_SECURE: "true", EMAIL_FROM: "a@b.c" });
  assert.equal(on587.smtp.secure, true);
  const off465 = resolveEmailConfig({ ...base, SMTP_HOST: "127.0.0.1", SMTP_PORT: "465", SMTP_SECURE: "false", EMAIL_FROM: "a@b.c" });
  assert.equal(off465.smtp.secure, false);
});

test("no SMTP host + Brevo credentials -> brevo-http fallback", () => {
  const cfg = resolveEmailConfig({ ...base, BREVO_API_KEY: "k", BREVO_FROM_EMAIL: "from@x.com" });
  assert.equal(cfg.kind, "brevo-http");
  assert.equal(cfg.fromAddress, "from@x.com");
});

test("nothing configured -> none (no silent Brevo use)", () => {
  assert.equal(resolveEmailConfig({ ...base }).kind, "none");
  assert.equal(resolveEmailConfig({ ...base, BREVO_API_KEY: "k" }).kind, "none");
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
