import { ArrowRight, QrCode, ShoppingCart, Smartphone } from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Step = { icon: LucideIcon; title: string };

const steps: Step[] = [
  { icon: QrCode, title: "Generate QR" },
  { icon: Smartphone, title: "Customer Scans" },
  { icon: ShoppingCart, title: "Place Order" },
];

const HowItWorks = () => (
  <section id="how-it-works" className="mx-auto max-w-5xl px-6 py-16 text-center">
    <h2 className="text-4xl font-extrabold text-slate-900">How It Works</h2>
    <p className="mt-2 text-lg text-slate-600">Simple steps to get started</p>

    <div className="mt-12 flex flex-col items-center justify-center gap-8 md:flex-row md:gap-6">
      {steps.map(({ icon: Icon, title }, i) => (
        <div key={title} className="flex items-center gap-6">
          <div className="flex w-48 flex-col items-center gap-4">
            <div className="relative flex h-24 w-24 items-center justify-center rounded-full bg-orange-100">
              <span className="absolute -top-2 left-1/2 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full bg-orange-500 text-sm font-bold text-white">
                {i + 1}
              </span>
              <Icon className="h-10 w-10 text-slate-900" strokeWidth={1.5} />
            </div>
            <h3 className="text-lg font-bold text-slate-900">{title}</h3>
          </div>
          {i < steps.length - 1 && (
            <ArrowRight className="hidden h-8 w-8 text-orange-300 md:block" strokeWidth={1.5} />
          )}
        </div>
      ))}
    </div>
  </section>
);

export default HowItWorks;