import { AlertCircle, CheckCircle2 } from "lucide-react";

type ToastProps = {
  message: string;
  type?: "success" | "error";
  onClose?: () => void;
};

const Toast = ({ message, type = "success", onClose }: ToastProps) => (
  <div
    role={type === "error" ? "alert" : "status"}
    aria-live={type === "error" ? "assertive" : "polite"}
    onClick={onClose}
    className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm font-semibold shadow-lg ${
      type === "success"
        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
        : "border-red-200 bg-red-50 text-red-700"
    }`}
  >
    {type === "success" ? (
      <CheckCircle2 className="h-4 w-4 shrink-0" />
    ) : (
      <AlertCircle className="h-4 w-4 shrink-0" />
    )}
    <span>{message}</span>
  </div>
);

export default Toast;
