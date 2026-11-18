import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

type DashboardPanelProps = {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  children: ReactNode;
};

const DashboardPanel = ({
  title,
  subtitle,
  icon: Icon,
  children,
}: DashboardPanelProps) => (
  <section className="rounded-2xl border border-orange-100 bg-white p-5 shadow-sm">
    <div className="flex items-start gap-3 border-b border-orange-50 pb-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-600">
        <Icon className="h-5 w-5" strokeWidth={1.8} />
      </span>
      <div>
        <h2 className="text-lg font-extrabold text-slate-900">{title}</h2>
        <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>
      </div>
    </div>

    <div className="pt-4">{children}</div>
  </section>
);

export default DashboardPanel;
