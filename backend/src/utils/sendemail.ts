// src/utils/sendEmail.ts
import { AppError } from "../error/AppError.js";

interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
}

export const sendEmail = async ({
  to,
  subject,
  html,
}: SendEmailOptions): Promise<void> => {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const fromEmail = process.env.BREVO_FROM_EMAIL?.trim();
  const fromName = process.env.BREVO_FROM_NAME?.trim() || "TableTap";

  if (!apiKey || !fromEmail) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "[DEV] BREVO_API_KEY or BREVO_FROM_EMAIL missing — skipping actual email send.",
      );
      return;
    }
    throw new AppError("Email service is not configured", 500);
  }

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      accept: "application/json",
      "api-key": apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: { name: fromName, email: fromEmail },
      to: [{ email: to }],
      subject,
      htmlContent: html,
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    console.error("Brevo email error:", response.status, errorBody);
    throw new AppError("Failed to send email", 502);
  }
};
