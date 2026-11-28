import { useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";

const passwordInputClassName =
  "w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

type PasswordFieldProps = {
  id: string;
  name: string;
  label: string;
  placeholder: string;
  autoComplete: string;
  icon: ReactNode;
};

// Password input that owns its own show/hide state.
const PasswordField = ({
  id,
  name,
  label,
  placeholder,
  autoComplete,
  icon,
}: PasswordFieldProps) => {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700">
        {label}
      </label>
      <div className="relative mt-2">
        {icon}
        <input
          id={id}
          name={name}
          type={showPassword ? "text" : "password"}
          autoComplete={autoComplete}
          required
          placeholder={placeholder}
          className={passwordInputClassName}
        />
        <button
          type="button"
          onClick={() => setShowPassword((visible) => !visible)}
          aria-label={showPassword ? `Hide ${label}` : `Show ${label}`}
          aria-controls={id}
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
  );
};

export default PasswordField;
