import { useState } from "react";
import { ArrowRight, CheckCircle2, Play, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import DemoModal from "./DemoModal";
import heroImage from "../../assets/qr.webp";

const perks = ["No app required", "Table-specific QR codes", "Live kitchen orders"];

const fadeLeft = "linear-gradient(to right, transparent 0%, #000 38%)";

const Hero = () => {
  const [showDemo, setShowDemo] = useState(false);

  return (
    <>
      <section className="relative overflow-hidden bg-linear-to-br from-white via-orange-50/70 to-orange-100/80">
    {/* Photo: right half on desktop, blended into the background */}
    <div
      className="pointer-events-none absolute inset-y-0 right-0 hidden w-[58%] lg:block"
      style={{ WebkitMaskImage: fadeLeft, maskImage: fadeLeft }}
    >
      <img
        src={heroImage}
        alt="TableTap QR code stand on a restaurant table"
        className="h-full w-full object-cover object-[60%_center]"
      />
    </div>

    <div className="relative mx-auto max-w-7xl px-6 py-16 lg:py-24">
      <div className="max-w-xl">
        <span className="inline-flex items-center gap-2 rounded-full bg-orange-100 px-4 py-2 text-sm font-medium text-slate-800">
          <Sparkles className="h-4 w-4 text-orange-500" />
          Smart Restaurant Management
        </span>

        <h1 className="mt-6 text-5xl font-extrabold leading-tight tracking-tight text-slate-900 sm:text-6xl">
          Scan. Order. <span className="text-orange-500">Enjoy.</span>
        </h1>

        <p className="mt-5 max-w-md text-xl leading-relaxed text-slate-600">
          Turn every restaurant table into a digital ordering point with TableTap.
        </p>

        <div className="mt-8 flex flex-wrap gap-4">
          <Link
            to="/signup"
            className="inline-flex items-center gap-2 rounded-full bg-orange-500 px-7 py-3.5 font-semibold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
          >
            Get Started <ArrowRight className="h-4 w-4" />
          </Link>
          <button
            type="button"
            onClick={() => setShowDemo(true)}
            className="inline-flex items-center gap-2 rounded-full border border-orange-300 bg-white px-7 py-3.5 font-semibold text-slate-900 transition hover:bg-orange-50"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-orange-500">
              <Play className="h-2.5 w-2.5 fill-white text-white" />
            </span>
            Watch Demo
          </button>
        </div>

        <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-3">
          {perks.map((p) => (
            <li key={p} className="flex items-center gap-2 text-sm text-slate-700">
              <CheckCircle2 className="h-5 w-5 fill-orange-500 text-white" />
              {p}
            </li>
          ))}
        </ul>
      </div>
    </div>

    {/* Photo on mobile/tablet: below the text */}
    <img
      src={heroImage}
      alt="TableTap QR code stand on a restaurant table"
      className="block h-72 w-full object-cover object-[60%_center] sm:h-96 lg:hidden"
    />
    </section>

    <DemoModal open={showDemo} onClose={() => setShowDemo(false)} />
    </>
  );
};

export default Hero;