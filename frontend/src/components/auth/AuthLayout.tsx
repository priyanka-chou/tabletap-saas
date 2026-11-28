import type { ReactNode } from "react";
import { ArrowLeft, QrCode } from "lucide-react";
import { Link } from "react-router-dom";

type AuthLayoutProps = {
  headingId: string;
  kicker: string;
  title: string;
  subtitle: string;
  children: ReactNode;
  footerPrompt?: string;
  footerLinkText?: string;
  footerLinkTo?: string;
};

// Shared shell for the auth pages so the visual design stays identical.
const AuthLayout = ({
  headingId,
  kicker,
  title,
  subtitle,
  children,
  footerPrompt = "Already have an account?",
  footerLinkText = "Login",
  footerLinkTo = "/login",
}: AuthLayoutProps) => (
  <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#fffaf5] px-4 py-10 sm:px-6">
    <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-orange-200/40 blur-3xl" />
    <div className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-amber-200/40 blur-3xl" />

    <main className="relative w-full max-w-2xl">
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
        aria-labelledby={headingId}
        className="rounded-2xl border border-orange-100 bg-white p-6 shadow-sm sm:p-8"
      >
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-orange-500">
            {kicker}
          </p>
          <h1
            id={headingId}
            className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl"
          >
            {title}
          </h1>
          <p className="mt-2 text-sm text-slate-500">{subtitle}</p>
        </div>

        {children}

        <p className="mt-6 text-center text-sm text-slate-500">
          {footerPrompt}{" "}
          <Link
            to={footerLinkTo}
            className="font-semibold text-orange-600 transition hover:text-orange-700"
          >
            {footerLinkText}
          </Link>
        </p>

        <div className="mt-4 text-center">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-orange-600"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to home
          </Link>
        </div>
      </section>
    </main>
  </div>
);

export default AuthLayout;
