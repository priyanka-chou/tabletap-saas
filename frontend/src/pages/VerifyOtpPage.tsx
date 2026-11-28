import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { AuthLayout, OtpInput } from "../components/auth";
import Toast from "../components/ui/Toast";
import useCountdown from "../hooks/useCountdown";
import {
  clearSignupFlow,
  formatTimer,
  loadOtpTimers,
  loadSignupDetails,
  loadSignupOutcome,
  OTP_LIFETIME_SECONDS,
  RESEND_SECONDS,
  startOtpTimers,
} from "../utils/signupSession";
import { verifyOtp, sendOtp, toApiError } from "../services/authApi";

type VerificationStatus = "idle" | "error" | "expired" | "verified";

type ToastState = { type: "success" | "error"; message: string } | null;

const TOAST_DURATION_MS = 2000;

const VerifyOtpPage = () => {
  const details = loadSignupDetails();
  const outcome = loadSignupOutcome();

  // Load the timing state (resend / expiry) persisted by the previous
  // step. The OTP code itself is never displayed — the user types it
  // from the email they received.
  const [timers, setTimers] = useState(
    () => loadOtpTimers(),
  );
  const [otp, setOtp] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [status, setStatus] = useState<VerificationStatus>("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [toast, setToast] = useState<ToastState>(null);
  // 429 cooldown from the backend, separate from the session-level timer.
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);

  const navigate = useNavigate();

  const showToast = (next: ToastState) => {
    setToast(next);
    window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
  };

  const expiryRemaining = useCountdown(
    timers?.expiresAt ?? null,
    OTP_LIFETIME_SECONDS,
  );
  const resendRemaining = useCountdown(
    timers?.resendAvailableAt ?? null,
    RESEND_SECONDS,
  );
  const cooldownRemaining = useCountdown(cooldownUntil, undefined);

  // Effective resend gate: whichever timer is longer wins.
  const effectiveResendRemaining = Math.max(
    resendRemaining,
    cooldownRemaining,
  );

  if (!details || !timers) {
    return <Navigate to={details ? "/signup/send-otp" : "/signup"} replace />;
  }

  const isExpired =
    status !== "verified" && (status === "expired" || expiryRemaining === 0);

  const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage("");

    if (otp.length !== 6) {
      setStatus("error");
      setErrorMessage("Enter all 6 digits of the code.");
      return;
    }

    setIsLoading(true);
    try {
      // Call the backend to verify the OTP. On success the user's email
      // is marked as verified server-side.
      await verifyOtp(details.email, otp);

      setStatus("verified");
      clearSignupFlow();
      setIsLoading(false);
      showToast({ type: "success", message: "OTP verified successfully!" });
      window.setTimeout(() => navigate("/login"), 800);
    } catch (err: unknown) {
      const apiErr = toApiError(err);
      const message =
        apiErr.message ||
        "Could not verify the code. Please try again.";

      if (message.toLowerCase().includes("expired")) {
        setStatus("expired");
      } else {
        setStatus("error");
      }
      setErrorMessage(message);
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    if (effectiveResendRemaining > 0 || isLoading) return;
    setIsLoading(true);
    setErrorMessage("");
    try {
      // Request a fresh OTP from the backend. The code is emailed; the
      // UI only shows timers, never the code itself.
      await sendOtp(details.email);
      setTimers(startOtpTimers(details.email));
      setOtp("");
      setStatus("idle");
    } catch (err: unknown) {
      const apiErr = toApiError(err);
      if (apiErr.status === 429) {
        // Server-side cooldown → respect it, show the timer.
        const seconds = apiErr.retryAfterSeconds ?? RESEND_SECONDS;
        setCooldownUntil(Date.now() + seconds * 1000);
        setStatus("idle");
        setErrorMessage(apiErr.message || "Please wait before resending.");
      } else {
        setStatus("idle");
        setErrorMessage(
          apiErr.message || "Could not send OTP. Please try again.",
        );
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleStartOver = () => {
    clearSignupFlow();
    navigate("/signup");
  };

  const copy =
    status === "verified"
      ? {
          kicker: "All set",
          title: "Email verified!",
          subtitle: "Your email has been confirmed. Sign in to continue.",
        }
      : {
          kicker: "Step 3 of 3",
          title: "Verify your email",
          subtitle:
            outcome === "resumed"
              ? "Enter the 6-digit code sent to your email to finish verifying this account."
              : "Enter the 6-digit code sent to your email.",
        };

  return (
    <AuthLayout
      headingId="verify-otp-heading"
      kicker={copy.kicker}
      title={copy.title}
      subtitle={copy.subtitle}
    >
      {toast && (
        <div className="fixed right-4 top-4 z-50">
          <Toast
            message={toast.message}
            type={toast.type}
            onClose={() => setToast(null)}
          />
        </div>
      )}

      {status === "verified" ? (
        <div className="mx-auto max-w-md text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-50 text-emerald-600">
            <CheckCircle2 className="h-8 w-8" strokeWidth={1.8} />
          </span>
          <p className="mt-5 text-sm leading-relaxed text-slate-600">
            Your email has been verified. Use your credentials to sign in.
          </p>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <Link
              to="/login"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
            >
              Go to Login
              <ArrowRight className="h-4 w-4" />
            </Link>
            <button
              type="button"
              onClick={handleStartOver}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-orange-200 bg-white px-4 py-3 text-sm font-bold text-slate-700 transition hover:bg-orange-50"
            >
              <RefreshCw className="h-4 w-4" />
              Start over
            </button>
          </div>
        </div>
      ) : (
        <div className="mx-auto max-w-md">
          {errorMessage && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="mt-5 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
            <Clock3 className="h-4 w-4 text-orange-500" />
            {isExpired
              ? "Code expired — request a new one"
              : `Code expires in ${formatTimer(expiryRemaining)}`}
          </div>

          <form onSubmit={handleVerify} className="mt-4 space-y-5">
            <div>
              <label
                htmlFor="otp-1"
                className="block text-center text-sm font-semibold text-slate-700"
              >
                Enter 6-digit code
              </label>
              <div className="mt-3">
                <OtpInput
                  value={otp}
                  onChange={(value) => {
                    setOtp(value);
                    setErrorMessage("");
                    if (status === "error" || status === "expired") {
                      setStatus("idle");
                    }
                  }}
                  disabled={isLoading}
                  invalid={status === "error" || isExpired}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading || otp.length !== 6}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none"
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {isLoading ? "Verifying..." : "Verify OTP"}
            </button>
          </form>

          <div className="mt-5 flex flex-col gap-3 border-t border-orange-50 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={handleResend}
              disabled={effectiveResendRemaining > 0 || isLoading}
              className="inline-flex items-center justify-center gap-2 text-sm font-bold text-orange-600 transition hover:text-orange-700 disabled:cursor-not-allowed disabled:text-slate-400"
            >
              <RefreshCw className="h-4 w-4" />
              {effectiveResendRemaining > 0
                ? `Resend in ${formatTimer(effectiveResendRemaining)}`
                : "Resend OTP"}
            </button>
            <Link
              to="/signup"
              className="inline-flex items-center justify-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-orange-600"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to details
            </Link>
          </div>
        </div>
      )}
    </AuthLayout>
  );
};

export default VerifyOtpPage;
