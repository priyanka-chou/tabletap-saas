// import { useState, type FormEvent } from "react";
// import { AlertCircle, CheckCircle2, Loader2, Mail, Send } from "lucide-react";
// // import { Link } from "react-router-dom";
// import { AuthLayout } from "../components/auth";
// import { forgotPassword } from "../services/authApi";

// const inputClassName =
//   "w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

// const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// const ForgotPasswordPage = () => {
//   const [isLoading, setIsLoading] = useState(false);
//   const [errorMessage, setErrorMessage] = useState("");
//   const [sentTo, setSentTo] = useState<string | null>(null);

//   const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
//     event.preventDefault();
//     const form = new FormData(event.currentTarget);
//     const email = String(form.get("email") ?? "").trim();

//     if (!email) {
//       setErrorMessage("Please enter your email address.");
//       return;
//     }
//     if (!EMAIL_PATTERN.test(email)) {
//       setErrorMessage("Please enter a valid email address.");
//       return;
//     }

//     setErrorMessage("");
//     setIsLoading(true);
//     try {
//       // Calls POST /api/auth/forgot-password
//       await forgotPassword(email);
//       setSentTo(email);
//     } catch (err: unknown) {
//       const message =
//         (err as { response?: { data?: { message?: string } } })?.response?.data
//           ?.message ?? "Could not send the reset link. Please try again.";
//       setErrorMessage(message);
//     } finally {
//       setIsLoading(false);
//     }
//   };

//   return (
//     <AuthLayout
//       headingId="forgot-password-heading"
//       kicker="Restaurant Panel"
//       title="Forgot Password?"
//       subtitle="Enter your email and we'll send you a link to reset your password."
//       footerPrompt="Remembered your password?"
//       footerLinkText="Back to Login"
//       footerLinkTo="/login"
//     >
//       <div className="mx-auto max-w-md">
//         {sentTo ? (
//           <div className="space-y-5">
//             <div
//               role="status"
//               className="flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800"
//             >
//               <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
//               <span>
//                 If an account exists for <strong>{sentTo}</strong>, a reset link
//                 is on its way. Check your inbox and spam folder.
//               </span>
//             </div>
//             {/* <button
//               type="button"
//               onClick={() => setSentTo(null)}
//               className="w-full rounded-xl border border-orange-200 bg-white px-4 py-3 text-sm font-bold text-orange-600 transition hover:bg-orange-50 focus:outline-none focus:ring-2 focus:ring-orange-300"
//             >
//               Use a different email
//             </button> */}
//             {/* <Link
//               to="/login"
//               className="flex items-center justify-center gap-2 text-sm font-semibold text-orange-600 transition hover:text-orange-700"
//             >
//               <ArrowLeft className="h-4 w-4" />
//               Back to Login
//             </Link> */}
//           </div>
//         ) : (
//           <form onSubmit={handleSubmit} noValidate className="space-y-5">
//             <div>
//               <label
//                 htmlFor="email"
//                 className="block text-sm font-semibold text-slate-700"
//               >
//                 Email address
//               </label>
//               <div className="relative mt-2">
//                 <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
//                 <input
//                   id="email"
//                   name="email"
//                   type="email"
//                   autoComplete="email"
//                   required
//                   placeholder="you@restaurant.com"
//                   className={inputClassName}
//                 />
//               </div>
//             </div>

//             {errorMessage && (
//               <div
//                 role="alert"
//                 className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
//               >
//                 <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
//                 <span>{errorMessage}</span>
//               </div>
//             )}

//             <button
//               type="submit"
//               disabled={isLoading}
//               className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none"
//             >
//               {isLoading ? (
//                 <Loader2 className="h-4 w-4 animate-spin" />
//               ) : (
//                 <Send className="h-4 w-4" />
//               )}
//               {isLoading ? "Sending..." : "Send reset link"}
//             </button>
//           </form>
//         )}
//       </div>
//     </AuthLayout>
//   );
// };

// export default ForgotPasswordPage;

import { useState, type FormEvent } from "react";
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Mail, Send } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { AuthLayout } from "../components/auth";
import { forgotPassword } from "../services/authApi";

const inputClassName =
  "w-full rounded-xl border border-orange-100 bg-white py-3 pl-11 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ForgotPasswordPage = () => {
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const navigate = useNavigate();
  const [sentTo, setSentTo] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();

    if (!email) {
      setErrorMessage("Please enter your email address.");
      return;
    }
    if (!EMAIL_PATTERN.test(email)) {
      setErrorMessage("Please enter a valid email address.");
      return;
    }

    setErrorMessage("");
    setIsLoading(true);
    try {
      // Calls POST /api/auth/forgot-password
      await forgotPassword(email);
      setSentTo(email);
      navigate("/reset-password", { state: { email } });
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message ?? "Could not send the reset link. Please try again.";
      setErrorMessage(message);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      headingId="forgot-password-heading"
      kicker="Restaurant Panel"
      title="Forgot Password?"
      subtitle="Enter your email and we'll send you a link to reset your password."
      footerPrompt="Remembered your password?"
      footerLinkText="Back to Login"
      footerLinkTo="/login"
    >
      <div className="mx-auto max-w-md">
        {sentTo ? (
          <div className="space-y-5">
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                If an account exists for <strong>{sentTo}</strong>, a reset link
                is on its way. Check your inbox and spam folder.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSentTo(null)}
              className="w-full rounded-xl border border-orange-200 bg-white px-4 py-3 text-sm font-bold text-orange-600 transition hover:bg-orange-50 focus:outline-none focus:ring-2 focus:ring-orange-300"
            >
              Use a different email
            </button>
            <Link
              to="/login"
              className="flex items-center justify-center gap-2 text-sm font-semibold text-orange-600 transition hover:text-orange-700"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Login
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div>
              <label
                htmlFor="email"
                className="block text-sm font-semibold text-slate-700"
              >
                Email address
              </label>
              <div className="relative mt-2">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@restaurant.com"
                  className={inputClassName}
                />
              </div>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none"
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {isLoading ? "Sending..." : "Send reset link"}
            </button>
          </form>
        )}
      </div>
    </AuthLayout>
  );
};

export default ForgotPasswordPage;