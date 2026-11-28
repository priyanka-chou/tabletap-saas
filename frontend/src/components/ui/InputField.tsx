import type { ReactNode } from "react";

const inputClassName =
  "w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

type InputFieldProps = {
  id: string;
  name: string;
  label: string;
  type: string;
  placeholder: string;
  autoComplete: string;
  icon: ReactNode;
  required?: boolean;
};

// A simple labelled input with an optional icon, used by the signup form.
const InputField = ({
  id,
  name,
  label,
  type,
  placeholder,
  autoComplete,
  icon,
  required = false,
}: InputFieldProps) => (
  <div>
    <label htmlFor={id} className="block text-sm font-semibold text-slate-700">
      {label}
    </label>
    <div className="relative mt-2">
      {icon}
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        required={required}
        placeholder={placeholder}
        className={inputClassName}
      />
    </div>
  </div>
);

export default InputField;
