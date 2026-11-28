import { randomInt } from "node:crypto";

/**
 * generateOtp — cryptographically secure 6-digit numeric OTP.
 *
 * Uses node:crypto randomInt backed by the OS CSPRNG.
 * Leading zeros are preserved so the result is always exactly
 * 6 characters long (e.g. "001234", not "1234").
 */
export function generateOtp(digits = 6): string {
  const value = randomInt(0, 10 ** digits);
  return value.toString().padStart(digits, "0");
}
