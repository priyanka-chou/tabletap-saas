import { useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  Clock3,
  Loader2,
  Lock,
  Mail,
  Store,
  UserRound,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { AuthLayout } from "../components/auth";
import InputField from "../components/ui/InputField";
import PasswordField from "../components/ui/PasswordField";
import {
  saveSignupDetails,
  saveSignupOutcome,
  startOtpTimers,
} from "../utils/signupSession";
import { isValidPlan, saveSelectedPlan } from "../utils/planSession";
import { signup, toApiError } from "../services/authApi";

const SignupPage = () => {
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  // 429 cooldown: when set, the submit button is disabled and a timer is shown.
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const navigate = useNavigate();

  // Capture the plan query param on arrival so it can be restored after login.
  const planParam = new URLSearchParams(window.location.search).get("plan");
  if (isValidPlan(planParam)) {
    saveSelectedPlan(planParam);
  }

  // Tick the cooldown timer down to zero.
  useEffect(() => {
    if (cooldownUntil === null) return;
    const tick = () => {
      setCooldownSeconds(() => {
        const remaining = Math.max(
          0,
          Math.ceil((cooldownUntil - Date.now()) / 1000),
        );
        if (remaining === 0) {
          setCooldownUntil(null);
          return 0;
        }
        return remaining;
      });
    };
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [cooldownUntil]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    // Respect the 429 cooldown.
    if (cooldownUntil !== null && cooldownSeconds > 0) return;

    const form = new FormData(event.currentTarget);
    const ownerName = String(form.get("ownerName") ?? "").trim();
    const restaurantName = String(form.get("restaurantName") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");

    if (!ownerName || !restaurantName || !email || !password || !confirmPassword) {
      setErrorMessage("Please complete every field.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }
    if (password.length < 8) {
      setErrorMessage("Password must be at least 8 characters.");
      return;
    }

    setErrorMessage("");
    setIsLoading(true);
    try {
      const result = await signup({
        name: ownerName,
        restaurantName,
        email,
        password,
      });

      // Persist the details + outcome so the OTP pages can read them.
      saveSignupDetails({ ownerName, restaurantName, email });
      saveSignupOutcome(result.kind);
      // Start the resend / expiry timers. The actual OTP code was
      // emailed by the backend and is never displayed in the UI.
      startOtpTimers(email);
      navigate("/signup/send-otp");
    } catch (err: unknown) {
      const apiErr = toApiError(err);

      if (apiErr.status === 409) {
        // Verified account exists → send straight to login.
        saveSignupDetails({ ownerName, restaurantName, email });
        navigate("/login");
        return;
      }

      if (apiErr.status === 429) {
        // Cooldown → show a timer, disable the button.
        const seconds = apiErr.retryAfterSeconds ?? 60;
        setCooldownUntil(Date.now() + seconds * 1000);
        setCooldownSeconds(seconds);
        setErrorMessage(apiErr.message);
        return;
      }

      setErrorMessage(
        apiErr.message || "Could not create your account. Please try again.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      headingId="signup-heading"
      kicker="Get Started"
      title="Create your account"
      subtitle="Start managing your restaurant with TableTap"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid gap-5 sm:grid-cols-2">
          <InputField
            id="ownerName"
            name="ownerName"
            label="Owner Name"
            type="text"
            autoComplete="name"
            required
            placeholder="Your full name"
            icon={
              <UserRound className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            }
          />

          <InputField
            id="restaurantName"
            name="restaurantName"
            label="Restaurant Name"
            type="text"
            autoComplete="organization"
            required
            placeholder="Your restaurant name"
            icon={
              <Store className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            }
          />
        </div>

        <InputField
          id="email"
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          required
          placeholder="you@restaurant.com"
          icon={
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
          }
        />

        <div className="grid gap-5 sm:grid-cols-2">
          <PasswordField
            id="password"
            name="password"
            label="Password"
            placeholder="Create a password"
            autoComplete="new-password"
            icon={
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            }
          />
          <PasswordField
            id="confirmPassword"
            name="confirmPassword"
            label="Confirm Password"
            placeholder="Re-enter your password"
            autoComplete="new-password"
            icon={
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            }
          />
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {cooldownUntil !== null && cooldownSeconds > 0 && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700"
          >
            <Clock3 className="h-4 w-4 shrink-0 text-amber-500" />
            <span>
              You can request a new OTP in{" "}
              <strong className="font-bold">{cooldownSeconds}s</strong>
            </span>
          </div>
        )}

        <button
          type="submit"
          disabled={isLoading || (cooldownUntil !== null && cooldownSeconds > 0)}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none"
        >
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ArrowRight className="h-4 w-4" />
          )}
          {isLoading ? "Sending..." : "Send OTP"}
        </button>
      </form>
    </AuthLayout>
  );
};

export default SignupPage;
