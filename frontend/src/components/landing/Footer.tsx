import { ConciergeBell } from "lucide-react";
import type { ReactNode } from "react";

const SocialLink = ({ label, children }: { label: string; children: ReactNode }) => (
  <a
    href="#"
    aria-label={label}
    className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-900 transition hover:bg-orange-100 hover:text-orange-500"
  >
    {children}
  </a>
);

const Footer = () => (
  <footer className="mt-8 border-t border-slate-100">
    <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 px-6 py-8 md:flex-row">
      <div className="flex items-center gap-3">
        <ConciergeBell className="h-9 w-9 text-orange-500" />
        <div>
          <p className="text-xl font-extrabold leading-none text-slate-900">
            Table<span className="text-orange-500">Tap</span>
          </p>
          <p className="mt-1 text-xs text-slate-600">QR Restaurant Ordering</p>
        </div>
      </div>

      <div className="flex items-center gap-3 text-sm text-slate-700">
        <a href="#" className="hover:text-orange-500">Privacy Policy</a>
        <span className="text-slate-300">|</span>
        <a href="#" className="hover:text-orange-500">Terms of Service</a>
      </div>

      <p className="text-sm text-slate-700">© 2026 TableTap. All rights reserved.</p>

      <div className="flex items-center gap-3">
        <SocialLink label="GitHub">
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
            <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.4-5.27 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
          </svg>
        </SocialLink>
        <SocialLink label="LinkedIn">
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
            <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4v11.5H3V9.75Zm6.5 0h3.83v1.57h.05c.53-1 1.84-2.07 3.78-2.07 4.04 0 4.79 2.66 4.79 6.12v5.88h-4v-5.2c0-1.24-.02-2.84-1.73-2.84-1.73 0-2 1.35-2 2.75v5.29h-4V9.75Z" />
          </svg>
        </SocialLink>
        <SocialLink label="Twitter">
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
            <path d="M22 5.92a8.2 8.2 0 0 1-2.36.65 4.1 4.1 0 0 0 1.8-2.27 8.2 8.2 0 0 1-2.6 1 4.1 4.1 0 0 0-7 3.74A11.64 11.64 0 0 1 3.4 4.75a4.1 4.1 0 0 0 1.27 5.47 4.07 4.07 0 0 1-1.86-.51v.05a4.1 4.1 0 0 0 3.29 4.02 4.1 4.1 0 0 1-1.85.07 4.1 4.1 0 0 0 3.83 2.85A8.23 8.23 0 0 1 2 18.46a11.6 11.6 0 0 0 6.29 1.84c7.55 0 11.67-6.25 11.67-11.67l-.01-.53A8.3 8.3 0 0 0 22 5.92Z" />
          </svg>
        </SocialLink>
      </div>
    </div>
  </footer>
);

export default Footer;