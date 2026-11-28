import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AuthLayout } from "../components/auth";
import {
  forgotPassword,
  resetPassword,
  toApiError,
  verifyResetOtp,
} from "../services/authApi";

const inputClassName =
  "w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

const passwordInputClassName =
  "w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

const primaryButtonClassName =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_PATTERN = /^\d{6}$/;

type Step = "otp" | "password" | "done";

const ResetPasswordPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const emailFromState =
    (location.state as { email?: string } | null)?.email ?? "";

  const [step, setStep] = useState<Step>("otp");
  const [email, setEmail] = useState(emailFromState);
  const [resetToken, setResetToken] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [infoMessage, setInfoMessage] = useState("");

  // Step 1: verify the 6-digit code -> get short-lived reset token.
  const handleVerifyOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const otp = String(form.get("otp") ?? "").trim();
    const cleanEmail = email.trim().toLowerCase();

    setInfoMessage("");
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      setErrorMessage("Please enter a valid email address.");
      return;
    }
    if (!OTP_PATTERN.test(otp)) {
      setErrorMessage("Enter the 6-digit code we emailed you.");
      return;
    }

    setErrorMessage("");
    setIsLoading(true);
    try {
      const token = await verifyResetOtp(cleanEmail, otp);
      setResetToken(token);
      setStep("password");
    } catch (err: unknown) {
      setErrorMessage(toApiError(err).message);
    } finally {
      setIsLoading(false);
    }
  };

  // Step 2: set the new password using the reset token.
  const handleResetPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("confirm") ?? "");

    if (password.length < 8) {
      setErrorMessage("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    setErrorMessage("");
    setIsLoading(true);
    try {
      await resetPassword(resetToken, password);
      setStep("done");
      window.setTimeout(() => navigate("/login", { replace: true }), 2000);
    } catch (err: unknown) {
      const apiErr = toApiError(err);
      setErrorMessage(apiErr.message);
      // Reset token expires after 10 minutes; send the user back to step 1.
      if (apiErr.status === 400 || apiErr.status === 401) {
        setResetToken("");
        setStep("otp");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      setErrorMessage("Enter your email address to get a new code.");
      return;
    }
    setErrorMessage("");
    setInfoMessage("");
    setIsResending(true);
    try {
      await forgotPassword(cleanEmail);
      setInfoMessage("A new code has been sent to your email.");
    } catch (err: unknown) {
      setErrorMessage(toApiError(err).message);
    } finally {
      setIsResending(false);
    }
  };

  const messages = (
    <>
      {infoMessage && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{infoMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}
    </>
  );

  return (
    <AuthLayout
      headingId="reset-password-heading"
      kicker="Restaurant Panel"
      title="Reset Password"
      subtitle={
        step === "otp"
          ? "Enter the 6-digit code we emailed you."
          : "Choose a new password for your account."
      }
      footerPrompt="Remembered your password?"
      footerLinkText="Back to Login"
      footerLinkTo="/login"
    >
      <div className="mx-auto max-w-md">
        {step === "otp" && (
          <form onSubmit={handleVerifyOtp} noValidate className="space-y-5">
            <div>
              <label
                htmlFor="email"
                className="block text-sm font-semibold text-slate-700"
              >
                Email address
              </label>
              <div className="relative mt-2">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@restaurant.com"
                  className={inputClassName}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="otp"
                  className="block text-sm font-semibold text-slate-700"
                >
                  6-digit code
                </label>
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={isResending}
                  className="text-sm font-semibold text-orange-600 transition hover:text-orange-700 disabled:opacity-50"
                >
                  {isResending ? "Sending..." : "Resend code"}
                </button>
              </div>
              <div className="relative mt-2">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  id="otp"
                  name="otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  className={inputClassName}
                />
              </div>
            </div>

            {messages}

            <button type="submit" disabled={isLoading} className={primaryButtonClassName}>
              {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              {isLoading ? "Verifying..." : "Verify code"}
            </button>
          </form>
        )}

        {step === "password" && (
          <form onSubmit={handleResetPassword} noValidate className="space-y-5">
            <div>
              <label
                htmlFor="password"
                className="block text-sm font-semibold text-slate-700"
              >
                New password
              </label>
              <div className="relative mt-2">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  className={passwordInputClassName}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
                >
                  {showPassword ? (
                    <EyeOff className="h-5 w-5" strokeWidth={1.8} />
                  ) : (
                    <Eye className="h-5 w-5" strokeWidth={1.8} />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="confirm"
                className="block text-sm font-semibold text-slate-700"
              >
                Confirm new password
              </label>
              <div className="relative mt-2">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  id="confirm"
                  name="confirm"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  className={inputClassName}
                />
              </div>
            </div>

            {messages}

            <button type="submit" disabled={isLoading} className={primaryButtonClassName}>
              {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              {isLoading ? "Updating..." : "Update password"}
            </button>
          </form>
        )}

        {step === "done" && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Password updated. Taking you to{" "}
              <Link to="/login" className="font-semibold underline">
                Login
              </Link>
              ...
            </span>
          </div>
        )}
      </div>
    </AuthLayout>
  );
};

export default ResetPasswordPage;