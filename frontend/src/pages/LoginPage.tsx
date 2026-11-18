import { useState } from "react";
import { ArrowRight, Eye, EyeOff, Lock, Mail, QrCode } from "lucide-react";
import { Link } from "react-router-dom";

const LoginPage = () => {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#fffaf5] px-4 py-10 sm:px-6">
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-orange-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-amber-200/40 blur-3xl" />

      <main className="relative w-full max-w-md">
        <div className="mb-6 flex justify-center">
          <Link to="/" className="flex items-center gap-3" aria-label="TableTap home">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-orange-500 text-white shadow-sm">
              <QrCode className="h-5 w-5" strokeWidth={2} />
            </span>
            <span className="text-xl font-extrabold text-slate-900">
              Table<span className="text-orange-500">Tap</span>
            </span>
          </Link>
        </div>

        <section
          aria-labelledby="login-heading"
          className="rounded-2xl border border-orange-100 bg-white p-6 shadow-sm sm:p-8"
        >
          <div className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-widest text-orange-500">
              Restaurant Panel
            </p>
            <h1
              id="login-heading"
              className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl"
            >
              Welcome Back
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              Sign in to manage your restaurant, orders and tables.
            </p>
          </div>

          <form onSubmit={(event) => event.preventDefault()} className="space-y-5">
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
                  className="w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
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
                  Forgot password?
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
                  className="w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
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

            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300"
            >
              Login
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-500">
            Don&apos;t have an account?{" "}
            <Link
              to="/register"
              className="font-semibold text-orange-600 transition hover:text-orange-700"
            >
              Register
            </Link>
          </p>
        </section>
      </main>
    </div>
  );
};

export default LoginPage;
