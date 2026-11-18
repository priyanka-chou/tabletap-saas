import { BarChart3, ChefHat, Armchair, QrCode, UtensilsCrossed, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Feature = { icon: LucideIcon; label: string };

const features: Feature[] = [
  { icon: QrCode, label: "QR Table Ordering" },
  { icon: Zap, label: "Live Order Updates" },
  { icon: Armchair, label: "Table-Specific QR Codes" },
  { icon: UtensilsCrossed, label: "Easy Menu Management" },
  { icon: ChefHat, label: "Kitchen Order Management" },
  { icon: BarChart3, label: "Sales & Analytics" },
];

const FeatureStrip = () => (
  <section id="features" className="mx-auto max-w-7xl px-6 py-8">
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
      {features.map(({ icon: Icon, label }) => (
        <div
          key={label}
          className="flex flex-col items-center gap-3 rounded-2xl bg-orange-50 px-4 py-6 text-center transition hover:-translate-y-1 hover:shadow-md hover:shadow-orange-100"
        >
          <Icon className="h-10 w-10 text-orange-500" strokeWidth={1.75} />
          <span className="text-sm font-medium leading-snug text-slate-700">{label}</span>
        </div>
      ))}
    </div>
  </section>
);

export default FeatureStrip;
