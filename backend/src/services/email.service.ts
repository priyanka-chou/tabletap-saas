/**
 * Email service — transactional email for signup OTPs and password-reset
 * codes, delivered exclusively via the Brevo HTTP API
 * (POST https://api.brevo.com/v3/smtp/email). SMTP is intentionally not
 * used anywhere in this codebase.
 *
 * Configuration (backend env only — never exposed to the frontend):
 *   BREVO_API_KEY     Brevo API key (https://app.brevo.com/account/api-keys)
 *   BREVO_FROM_EMAIL  verified Brevo sender address
 *   BREVO_FROM_NAME   sender display name (default "TableTap")
 *   EMAIL_FROM_NAME   accepted alias for the display name (takes precedence)
 *
 * Failure behavior: in production a provider/config failure propagates so
 * callers never report false delivery success. In development the failure
 * is swallowed with a generic log line (label + recipient + error code
 * only — never OTPs, tokens, or credentials) so local flows keep working.
 */

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";

/** True when running locally; the dev fallback applies only in this mode. */
const IS_DEV = process.env.NODE_ENV === "development";

export type EmailConfig =
  | { kind: "brevo-http"; apiKey: string; fromAddress: string; fromName: string }
  | { kind: "none" };

/**
 * Resolve the delivery configuration from environment variables.
 * Pure (no I/O) so it can be unit-tested with synthetic env objects.
 * Brevo HTTP is the only delivery path; there is no SMTP fallback.
 */
export function resolveEmailConfig(
  env: NodeJS.ProcessEnv = process.env,
): EmailConfig {
  const apiKey = env.BREVO_API_KEY?.trim();
  const fromAddress = env.BREVO_FROM_EMAIL?.trim() || env.EMAIL_FROM?.trim();
  if (apiKey && fromAddress) {
    return {
      kind: "brevo-http",
      apiKey,
      fromAddress,
      fromName:
        env.EMAIL_FROM_NAME?.trim() || env.BREVO_FROM_NAME?.trim() || "TableTap",
    };
  }
  return { kind: "none" };
}

/**
 * Configuration presence check used at boot. Brevo HTTP has no cheap ping
 * endpoint, so this verifies configuration only (no network call) and
 * never throws for connectivity reasons.
 */
export async function verifyEmailConnection(): Promise<boolean> {
  return resolveEmailConfig().kind === "brevo-http";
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

  if (config.kind !== "brevo-http") {
    throw new Error(
      "Email service is not configured. Set BREVO_API_KEY and BREVO_FROM_EMAIL.",
    );
  }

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
}

/**
 * Run a delivery attempt. In development, failures are swallowed with a
 * generic log line (label + recipient + error code only — never codes or
 * tokens) so local flows keep working; in production the original error
 * propagates so callers never report false delivery success.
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
