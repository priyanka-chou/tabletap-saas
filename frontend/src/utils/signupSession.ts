// Frontend session helpers for the signup / OTP flow.
//
// These helpers track ONLY timing state (when the user can resend, when
// the OTP expires) so the resend / expiry timers keep counting across
// routes via sessionStorage. They never generate or display an OTP code —
// the code lives in the user's email.

// Must match the backend's OTP_RESEND_COOLDOWN_SECONDS (60 s).
export const RESEND_SECONDS = 60;
// 10 min, matches backend OTP_EXPIRY_MINUTES.
export const OTP_LIFETIME_SECONDS = 600;

const DETAILS_KEY = "tabletap.signup.details";
const TIMERS_KEY = "tabletap.signup.timers";
const OUTCOME_KEY = "tabletap.signup.outcome";

export type SignupDetails = {
  ownerName: string;
  restaurantName: string;
  email: string;
};

export type SignupOutcome = "created" | "resumed";

/**
 * Timing state for the current OTP. The code itself is never stored —
 * only the timestamps that gate the resend / expiry timers.
 */
export type OtpTimers = {
  email: string;
  /** When the user may request a fresh OTP again (resend cooldown). */
  resendAvailableAt: number;
  /** When the current OTP stops being valid. */
  expiresAt: number;
};

export const formatTimer = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(
    seconds % 60,
  ).padStart(2, "0")}`;

// Timestamps are stored in sessionStorage, so timers keep counting across routes.
export const getRemainingSeconds = (timestamp: number) =>
  Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));

export const saveSignupDetails = (details: SignupDetails) => {
  sessionStorage.setItem(DETAILS_KEY, JSON.stringify(details));
};

export const loadSignupDetails = (): SignupDetails | null => {
  const raw = sessionStorage.getItem(DETAILS_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as SignupDetails;
    return parsed.email ? parsed : null;
  } catch {
    return null;
  }
};

export const saveSignupOutcome = (outcome: SignupOutcome) => {
  sessionStorage.setItem(OUTCOME_KEY, outcome);
};

export const loadSignupOutcome = (): SignupOutcome | null => {
  const raw = sessionStorage.getItem(OUTCOME_KEY);
  return raw === "created" || raw === "resumed" ? raw : null;
};

export const saveOtpTimers = (timers: OtpTimers) => {
  sessionStorage.setItem(TIMERS_KEY, JSON.stringify(timers));
};

export const loadOtpTimers = (): OtpTimers | null => {
  const raw = sessionStorage.getItem(TIMERS_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as OtpTimers;
    return parsed.email ? parsed : null;
  } catch {
    return null;
  }
};

/**
 * Record that an OTP was just sent for this email and start the two
 * timers (resend cooldown + expiry). Called after a successful
 * /auth/signup or /auth/send-otp response.
 */
export const startOtpTimers = (email: string): OtpTimers => {
  const now = Date.now();
  const timers: OtpTimers = {
    email,
    expiresAt: now + OTP_LIFETIME_SECONDS * 1000,
    resendAvailableAt: now + RESEND_SECONDS * 1000,
  };
  saveOtpTimers(timers);
  return timers;
};

export const clearSignupFlow = () => {
  sessionStorage.removeItem(DETAILS_KEY);
  sessionStorage.removeItem(TIMERS_KEY);
  sessionStorage.removeItem(OUTCOME_KEY);
};
