/**
 * Email service — sends transactional emails via the Brevo HTTP API.
 *
 * The API key and sender address are read from the process environment
 * so no secrets are committed to source. Nothing is hardcoded.
 *
 * Development-mode fallback: when NODE_ENV === "development" and the
 * Brevo call fails (missing config, network error, or non-2xx response),
 * the OTP is logged to the terminal instead of throwing, so the signup
 * flow can still be completed locally without a live email provider.
 * Production behaviour is unchanged: any failure throws and the OTP is
 * never logged.
 */

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";

/** True when running locally; the dev fallback applies only in this mode. */
const IS_DEV = process.env.NODE_ENV === "development";

function readConfig(): { apiKey: string; fromEmail: string } {
  const apiKey = process.env.BREVO_API_KEY;
  const fromEmail = process.env.BREVO_FROM_EMAIL;

  const missing: string[] = [];
  if (!apiKey) missing.push("BREVO_API_KEY");
  if (!fromEmail) missing.push("BREVO_FROM_EMAIL");

  if (missing.length > 0) {
    throw new Error(
      `Email service is not configured. Missing environment variable(s): ${missing.join(", ")}`,
    );
  }

  return { apiKey: apiKey as string, fromEmail: fromEmail as string };
}

/**
 * Run an async Brevo send, and in dev mode swallow the error by logging
 * the OTP to the terminal so the caller's flow keeps going. In production
 * the error propagates untouched.
 */
async function sendOrDevFallback(
  label: string,
  email: string,
  otp: string,
  send: () => Promise<void>,
): Promise<void> {
  try {
    await send();
  } catch (err) {
    if (IS_DEV) {
      // Show WHY the email failed, otherwise the fallback hides the real problem.
      console.error(`[DEV] Email send failed (${label}):`, err instanceof Error ? err.message : err);
      console.log(`[DEV] ${label} for ${email}: ${otp}`);
      return;
    }
    throw err;
  }
}

/**
 * Send a signup-verification OTP email via Brevo.
 *
 * The message body clearly presents the 6-digit code and notes that it
 * expires in 5 minutes.
 *
 * @param email recipient address
 * @param otp   the 6-digit code to include in the body
 */
export async function sendOtpEmail(email: string, otp: string): Promise<void> {
  await sendOrDevFallback("Signup OTP", email, otp, async () => {
    const { apiKey, fromEmail } = readConfig();

    const response = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        to: [{ email, name: "TableTap User" }],
        sender: { email: fromEmail, name: "TableTap" },
        subject: "Your TableTap signup code",
        textContent: [
          "Hi,",
          "",
          `Your signup verification code is: ${otp}`,
          "",
          "This code is valid for 5 minutes. If you did not request this, you can safely ignore this email.",
          "",
          "— TableTap",
        ].join("\n"),
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(
        `Brevo API request failed with status ${response.status}: ${body || "no response body"}`,
      );
    }
  });
}

/**
 * Send a password-reset OTP email via Brevo.
 *
 * @param email recipient address
 * @param otp   the 6-digit code to include in the body
 */
export async function sendPasswordResetOtpEmail(
  email: string,
  otp: string,
): Promise<void> {
  await sendOrDevFallback("Password-reset OTP", email, otp, async () => {
    const { apiKey, fromEmail } = readConfig();

    const response = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        to: [{ email, name: "TableTap User" }],
        sender: { email: fromEmail, name: "TableTap" },
        subject: "Your TableTap password reset code",
        textContent: [
          "Hi,",
          "",
          `Your password reset code is: ${otp}`,
          "",
          "This code is valid for 5 minutes. If you did not request this, you can safely ignore this email.",
          "",
          "— TableTap",
        ].join("\n"),
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(
        `Brevo API request failed with status ${response.status}: ${body || "no response body"}`,
      );
    }
  });
}