import { ArrowRight, ConciergeBell } from "lucide-react";
import { Link } from "react-router-dom";

const CTABanner = () => (
  <section className="mx-auto max-w-7xl px-6 py-8">
    <div className="relative flex flex-col items-start justify-between gap-6 overflow-hidden rounded-3xl bg-orange-100 px-8 py-8 sm:flex-row sm:items-center md:px-12">
      <div className="relative z-10">
        <h2 className="text-2xl font-extrabold text-slate-900">
          Ready to make ordering effortless?
        </h2>
        <p className="mt-1 text-slate-700">
          Join thousands of restaurants using TableTap.
        </p>
      </div>

      <Link
        to="/signup"
        className="relative z-10 inline-flex items-center gap-2 rounded-full bg-orange-500 px-7 py-3.5 font-semibold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
      >
        Get Started <ArrowRight className="h-4 w-4" />
      </Link>

      <ConciergeBell
        className="pointer-events-none absolute -bottom-6 right-4 hidden h-32 w-32 text-orange-300/70 md:block"
        strokeWidth={1.25}
      />
    </div>
  </section>
);

export default CTABanner;
