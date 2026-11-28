import { useState } from "react";
import { ArrowRight, QrCode } from "lucide-react";
import { Menu } from "lucide-react";
import { useNavigate } from "react-router-dom";


const links = [
  { label: "Features", href: "#features" },
  { label: "How It Works", href: "#how-it-works" },
  { label: "Pricing", href: "#pricing" },
];

const Navbar = () => {

  const [isOpen, setIsOpen] = useState(false);
  const navigate = useNavigate();
  const closeMenu = () => setIsOpen(false);
  const goToLogin = () => {
    setIsOpen(false);
    navigate("/login");
  };

  return (

    <header className="sticky top-0 z-50 border-b border-orange-100 bg-white/90 backdrop-blur-md">
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">

        <a href="#home" className="flex items-center gap-2">

          <span className="grid h-10 w-10 place-items-center rounded-full bg-orange-500 text-white shadow-sm">
            <QrCode className="h-5 w-5" strokeWidth={2} />
          </span>

          <span className="text-xl font-extrabold text-slate-900">
            Table<span className="text-orange-500">Tap</span>
          </span>

        </a>

        <div className="hidden items-center gap-8 md:flex">
          {links.map((link) => (
            <a
              key={link.label}
              href={link.href}
              className="text-sm font-medium text-slate-700 transition hover:text-orange-500"
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="hidden items-center gap-5 md:flex">
          <button
            type="button"
            className="text-sm font-medium text-slate-700 transition hover:text-orange-500"
            onClick={goToLogin}
          >
            Login
          </button>
          
          <a
            href="#pricing"
            className="inline-flex items-center gap-2 rounded-full bg-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
          >
            Get Started <ArrowRight className="h-4 w-4" />
          </a>
        </div>

        <button
          type="button"
          className="rounded-full border border-orange-200 p-2 text-slate-900 md:hidden"
          aria-label="Toggle navigation menu"
          aria-controls="mobile-menu"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>
      </nav>
      

      {isOpen && (
        <div id="mobile-menu" className="border-t border-orange-100 bg-white md:hidden">
          <div className="mx-auto flex max-w-7xl flex-col gap-1 px-6 py-4">
            {links.map((link) => (
              <a
                key={link.label}
                href={link.href}
                onClick={closeMenu}
                className="rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-orange-50"
              >
                {link.label}
              </a>
            ))}
            <button
              type="button"
              onClick={goToLogin}
              className="rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-orange-50"
            >
              Login
            </button>
            <a
              href="#pricing"
              onClick={closeMenu}
              className="mt-2 inline-flex items-center justify-center gap-2 rounded-full bg-orange-500 px-6 py-2.5 text-sm font-semibold text-white"
            >
              Get Started <ArrowRight className="h-4 w-4" />
            </a>
          </div>
        </div>
      )}
    </header>
  );
};

export default Navbar;
