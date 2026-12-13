/**
 * Email service — transactional email for signup OTPs and password-reset
 * codes, delivered over standard SMTP (Gmail, Brevo SMTP relay, or any
 * SMTP provider) via nodemailer.
 *
 * Configuration (backend env only — never exposed to the frontend):
 *   SMTP_HOST     e.g. smtp.gmail.com / smtp-relay.brevo.com
 *   SMTP_PORT     465 (implicit TLS) or 587 (STARTTLS); default 587
 *   SMTP_SECURE   "true" for implicit TLS; defaults to true iff port 465
 *   SMTP_USER     provider login (optional for local sinks)
 *   SMTP_PASS     provider password / SMTP key
 *   EMAIL_FROM    verified sender address
 *   EMAIL_FROM_NAME  display name (default "TableTap")
 *
 * Legacy fallback: when SMTP_HOST is unset but BREVO_API_KEY +
 * BREVO_FROM_EMAIL are configured, delivery uses the Brevo HTTP API
 * (preserves existing deployments). When neither is configured, sends
 * throw in production; in development they fail soft (logged without
 * codes/tokens) so local flows keep working. OTPs and reset tokens are
 * never logged in any mode.
 */
import nodemailer, { type Transporter } from "nodemailer";

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";

/** True when running locally; delivery failures are swallowed (logged
 *  generically, without codes) only in this mode. */
const IS_DEV = process.env.NODE_ENV === "development";

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  fromAddress: string;
  fromName: string;
}

export type EmailConfig =
  | { kind: "smtp"; smtp: SmtpSettings }
  | { kind: "brevo-http"; apiKey: string; fromAddress: string; fromName: string }
  | { kind: "none" };

/**
 * Resolve the active delivery configuration from environment variables.
 * Pure (no I/O) so it can be unit-tested with synthetic env objects.
 * SMTP takes precedence; the Brevo HTTP API is the legacy fallback.
 */
export function resolveEmailConfig(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  const smtpHost = env.SMTP_HOST?.trim();
  if (smtpHost) {
    const port = Number.parseInt(env.SMTP_PORT ?? "", 10) || 587;
    const secureRaw = env.SMTP_SECURE?.trim().toLowerCase();
    const secure =
      secureRaw === "true" || secureRaw === "1"
        ? true
        : secureRaw === "false" || secureRaw === "0"
          ? false
          : port === 465;
    const user = env.SMTP_USER?.trim() || undefined;
    const pass = env.SMTP_PASS || undefined;
    const fromAddress =
      env.EMAIL_FROM?.trim() || user || "no-reply@tabletap.local";
    const fromName = env.EMAIL_FROM_NAME?.trim() || "TableTap";
    return {
      kind: "smtp",
      smtp: { host: smtpHost, port, secure, user, pass, fromAddress, fromName },
    };
  }

  const apiKey = env.BREVO_API_KEY?.trim();
  const fromEmail = env.BREVO_FROM_EMAIL?.trim() || env.EMAIL_FROM?.trim();
  if (apiKey && fromEmail) {
    return {
      kind: "brevo-http",
      apiKey,
      fromAddress: fromEmail,
      fromName: env.EMAIL_FROM_NAME?.trim() || "TableTap",
    };
  }

  return { kind: "none" };
}

let transporter: Transporter | null = null;

/** Build (not cached) an SMTP transporter with bounded timeouts. */
export function createTransporter(settings: SmtpSettings): Transporter {
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: settings.user ? { user: settings.user, pass: settings.pass ?? "" } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

function getTransporter(settings: SmtpSettings): Transporter {
  if (!transporter) transporter = createTransporter(settings);
  return transporter;
}

/**
 * Verify the configured transport is reachable/authenticated.
 * SMTP: performs a live verify handshake. Brevo HTTP: presence-only
 * (no cheap ping endpoint). Unconfigured: resolves false.
 * Never throws for connectivity reasons the caller may want to log —
 * SMTP verify errors propagate; boot code catches and logs generically.
 */
export async function verifyEmailConnection(): Promise<boolean> {
  const config = resolveEmailConfig();
  if (config.kind === "smtp") {
    await getTransporter(config.smtp).verify();
    return true;
  }
  return config.kind === "brevo-http";
}

// ─── Templates ─────────────────────────────────────────────────────────────

export interface OtpEmailContent {
  subject: string;
  text: string;
  html: string;
}

const CODE_HTML_STYLE =
  "font-size:32px;font-weight:800;letter-spacing:8px;color:#9a3412;background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:16px 24px;text-align:center;";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Build the branded HTML + plain-text content for an OTP email.
 * `code` is always a 6-digit numeric string generated server-side.
 */
export function buildOtpEmail(
  kind: "signup" | "reset",
  code: string,
): OtpEmailContent {
  const isSignup = kind === "signup";
  const subject = isSignup
    ? "Your TableTap signup code"
    : "Your TableTap password reset code";
  const intro = isSignup
    ? "Welcome to TableTap! Confirm your email with the code below to finish creating your restaurant account."
    : "We received a request to reset your TableTap password. Use the code below to continue.";
  const safeCode = escapeHtml(code);

  const text = [
    "Hi,",
    "",
    intro,
    "",
    `Your code is: ${code}`,
    "",
    "This code is valid for 5 minutes. If you did not request this, you can safely ignore this email.",
    "",
    "— TableTap",
  ].join("\n");

  const html = [
    `<!doctype html><html lang="en"><body style="margin:0;padding:0;background:#fffaf5;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">`,
    `<div style="max-width:560px;margin:0 auto;padding:32px 20px;">`,
    `<div style="background:#ffffff;border:1px solid #ffedd5;border-radius:16px;padding:32px 28px;box-shadow:0 4px 24px rgba(249,115,22,0.08);">`,
    `<p style="margin:0 0 4px;font-size:22px;font-weight:800;color:#9a3412;">TableTap</p>`,
    `<h1 style="margin:0 0 12px;font-size:20px;line-height:1.35;">${isSignup ? "Confirm your email" : "Reset your password"}</h1>`,
    `<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#475569;">${intro}</p>`,
    `<div style="${CODE_HTML_STYLE}">${safeCode}</div>`,
    `<p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#64748b;">This code is valid for 5 minutes. If you did not request this, you can safely ignore this email.</p>`,
    `</div>`,
    `<p style="margin:16px 0 0;text-align:center;font-size:12px;color:#94a3b8;">— TableTap</p>`,
    `</div></body></html>`,
  ].join("");

  return { subject, text, html };
}

// ─── Delivery ──────────────────────────────────────────────────────────────

async function deliver(email: string, content: OtpEmailContent): Promise<void> {
  const config = resolveEmailConfig();

  if (config.kind === "smtp") {
    await getTransporter(config.smtp).sendMail({
      from: { name: config.smtp.fromName, address: config.smtp.fromAddress },
      to: email,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    return;
  }

  if (config.kind === "brevo-http") {
    const response = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": config.apiKey,
      },
      body: JSON.stringify({
        to: [{ email, name: "TableTap User" }],
        sender: { email: config.fromAddress, name: config.fromName },
        subject: content.subject,
        textContent: content.text,
        htmlContent: content.html,
      }),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(
        `Brevo API request failed with status ${response.status}: ${body || "no response body"}`,
      );
    }
    return;
  }

  throw new Error(
    "Email service is not configured. Set SMTP_HOST (with SMTP_PORT/SMTP_SECURE/SMTP_USER/SMTP_PASS/EMAIL_FROM) or BREVO_API_KEY + BREVO_FROM_EMAIL.",
  );
}

/**
 * Run a delivery attempt. In development, failures are swallowed with a
 * generic log line (label + recipient + error code only — never the code
 * or any token) so local flows keep working; in production the original
 * error propagates so callers never report false delivery success.
 */
async function sendWithFallback(
  label: string,
  email: string,
  content: OtpEmailContent,
): Promise<void> {
  try {
    await deliver(email, content);
  } catch (err) {
    if (IS_DEV) {
      const code = (err as { code?: string })?.code ?? "SEND_FAILED";
      console.error(`[DEV] Email delivery failed (${label}, ${code}) for ${email}; continuing without delivery.`);
      return;
    }
    throw err;
  }
}

/**
 * Send a signup-verification OTP email (6-digit code, 5-minute expiry
 * enforced by the auth service).
 */
export async function sendOtpEmail(email: string, otp: string): Promise<void> {
  await sendWithFallback("Signup OTP", email, buildOtpEmail("signup", otp));
}

/**
 * Send a password-reset OTP email (6-digit code, 5-minute expiry enforced
 * by the auth service; the code exchanges for a short-lived reset JWT).
 */
export async function sendPasswordResetOtpEmail(
  email: string,
  otp: string,
): Promise<void> {
  await sendWithFallback("Password-reset OTP", email, buildOtpEmail("reset", otp));
}
