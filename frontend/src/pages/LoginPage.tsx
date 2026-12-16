import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AuthLayout } from "../components/auth";
import Toast from "../components/ui/Toast";
import { clearSelectedPlan, loadSelectedPlan } from "../utils/planSession";
import { login as authLogin } from "../services/authApi";

const inputClassName =
  "w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

const passwordInputClassName =
  "w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type ToastState = { type: "success" | "error"; message: string } | null;

const TOAST_DURATION_MS = 2000;

const LoginPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [toast, setToast] = useState<ToastState>(null);

  const showToast = (next: ToastState) => {
    setToast(next);
    window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
  };

  const handleSuccess = () => {
    showToast({ type: "success", message: "Login successful!" });

    // Read the intended destination from location state set by ProtectedRoute.
    const from = (location.state as { from?: string } | null)?.from;
    const selectedPlan = loadSelectedPlan();

    window.setTimeout(() => {
      if (from) {
        // Redirect back to the exact protected URL the user tried to reach
        // (e.g. /checkout?plan=BASIC or /restaurant/dashboard).
        navigate(from, { replace: true });
      } else if (selectedPlan) {
        clearSelectedPlan();
        navigate(`/checkout?plan=${selectedPlan}`);
      } else {
        navigate("/restaurant/dashboard");
      }
    }, TOAST_DURATION_MS);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");

    if (!email || !password) {
      setErrorMessage("Please enter both your email and password.");
      showToast({
        type: "error",
        message: "Please enter both your email and password.",
      });
      return;
    }
    if (!EMAIL_PATTERN.test(email)) {
      setErrorMessage("Please enter a valid email address.");
      showToast({ type: "error", message: "Please enter a valid email address." });
      return;
    }
    if (password.length < 8) {
      setErrorMessage("Password must be at least 8 characters.");
      showToast({ type: "error", message: "Password must be at least 8 characters." });
      return;
    }

    setErrorMessage("");
    setIsLoading(true);
    try {
      // Calls POST /api/auth/login (owner login) — stores the real JWT
      // on success via the shared authSession flow.
      await authLogin(email, password);
      handleSuccess();
    } catch (err: unknown) {
      const message =
        (err as {
          response?: {
            data?: {
              message?: string;
            };
          };
        })?.response?.data?.message ??
        "Login failed. Please check your credentials.";
      setErrorMessage(message);
      showToast({ type: "error", message });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      headingId="login-heading"
      kicker="Restaurant Panel"
      title="Welcome Back"
      subtitle="Sign in to manage your restaurant, orders and tables."
      footerPrompt="Don't have an account?"
      footerLinkText="Create Account"
      footerLinkTo="/signup"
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

      <div className="mx-auto max-w-md">
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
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
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="you@restaurant.com"
                className={inputClassName}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="password"
                className="block text-sm font-semibold text-slate-700"
              >
                Password
              </label>
              <Link
                to="/forgot-password"
                className="text-sm font-semibold text-orange-600 transition hover:text-orange-700"
              >
                Forgot Password?
              </Link>
            </div>

            <div className="relative mt-2">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                placeholder="Enter your password"
                className={passwordInputClassName}
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-controls="password"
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

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ArrowRight className="h-4 w-4" />
            )}
            {isLoading ? "Signing in..." : "Login"}
          </button>
        </form>
      </div>
    </AuthLayout>
  );
};

export default LoginPage;
