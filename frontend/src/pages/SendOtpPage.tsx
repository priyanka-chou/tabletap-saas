// import { useState } from "react";
// import {
//   ArrowLeft,
//   ArrowRight,
//   Clock3,
//   Loader2,
//   RefreshCw,
// } from "lucide-react";
// import { Link, Navigate, useNavigate } from "react-router-dom";
// import { AuthLayout } from "../components/auth";
// import Toast from "../components/ui/Toast";
// import useCountdown from "../hooks/useCountdown";
// import {
//   formatTimer,
//   getRemainingSeconds,
//   loadOtpTimers,
//   loadSignupDetails,
//   loadSignupOutcome,
//   OTP_LIFETIME_SECONDS,
//   RESEND_SECONDS,
//   startOtpTimers,
// } from "../utils/signupSession";
// import { sendOtp, toApiError } from "../services/authApi";

// type ToastState = { type: "success" | "error"; message: string } | null;

// const TOAST_DURATION_MS = 2000;

// const SendOtpPage = () => {
//   const details = loadSignupDetails();
//   const outcome = loadSignupOutcome();

//   // On arrival, reuse the timers persisted by SignupPage, or start a
//   // fresh set if the user landed here without going through signup
//   // (e.g. deep link). The OTP code itself is never displayed — it was
//   // emailed by the backend.
//   const [timers, setTimers] = useState(
//     () =>
//       loadOtpTimers() ??
//       (details ? startOtpTimers(details.email) : null),
//   );
//   const [isLoading, setIsLoading] = useState(false);
//   // 429 cooldown from the backend: when set, the resend button is disabled
//   // and a countdown is shown.
//   const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);

//   const resendRemaining = useCountdown(
//     timers?.resendAvailableAt ?? null,
//     RESEND_SECONDS,
//   );
//   const expiryRemaining = useCountdown(
//     timers?.expiresAt ?? null,
//     OTP_LIFETIME_SECONDS,
//   );
//   const cooldownRemaining = useCountdown(cooldownUntil, undefined);
//   const navigate = useNavigate();
//   const [toast, setToast] = useState<ToastState>(null);

//   const showToast = (next: ToastState) => {
//     setToast(next);
//     window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
//   };

//   if (!details || !timers) {
//     return <Navigate to="/signup" replace />;
//   }

//   // Effective resend gate: whichever timer is longer wins.
//   const effectiveResendRemaining = Math.max(
//     resendRemaining,
//     cooldownRemaining,
//   );

//   const handleResend = async () => {
//     if (effectiveResendRemaining > 0 || isLoading) return;
//     setIsLoading(true);
//     try {
//       // Request a fresh OTP from the backend. The code is emailed;
//       // the UI only shows timers, never the code itself.
//       await sendOtp(details.email);
//       setTimers(startOtpTimers(details.email));
//       showToast({ type: "success", message: "OTP sent successfully!" });
//     } catch (err: unknown) {
//       const apiErr = toApiError(err);
//       if (apiErr.status === 429) {
//         // Server-side cooldown → respect it, show the timer.
//         const seconds = apiErr.retryAfterSeconds ?? RESEND_SECONDS;
//         setCooldownUntil(Date.now() + seconds * 1000);
//         showToast({
//           type: "error",
//           message: apiErr.message || "Please wait before resending.",
//         });
//       } else {
//         showToast({
//           type: "error",
//           message:
//             apiErr.message || "Could not send OTP. Please try again.",
//         });
//       }
//     } finally {
//       setIsLoading(false);
//     }
//   };

//   const handleSendOtp = async () => {
//     if (isLoading) return;
//     setIsLoading(true);
//     try {
//       await sendOtp(details.email);
//       setTimers(startOtpTimers(details.email));
//       showToast({ type: "success", message: "OTP sent successfully!" });
//     } catch (err: unknown) {
//       const apiErr = toApiError(err);
//       if (apiErr.status === 429) {
//         const seconds = apiErr.retryAfterSeconds ?? RESEND_SECONDS;
//         setCooldownUntil(Date.now() + seconds * 1000);
//         showToast({
//           type: "error",
//           message: apiErr.message || "Please wait before resending.",
//         });
//       } else {
//         showToast({
//           type: "error",
//           message:
//             apiErr.message || "Could not send OTP. Please try again.",
//         });
//       }
//     }
//     setIsLoading(false);
//     window.setTimeout(() => {
//       navigate("/signup/verify-otp");
//     }, TOAST_DURATION_MS);
//   };

//   const copy =
//     outcome === "resumed"
//       ? {
//           kicker: "Step 2 of 3",
//           title: "Verify your email",
//           subtitle:
//             "Your account was found without a verified email. A fresh OTP has been sent to {email}.",
//         }
//       : {
//           kicker: "Step 2 of 3",
//           title: "Verify your email",
//           subtitle:
//             "A fresh OTP has been sent to {email}. Enter it on the next step.",
//         };

//   const subtitle = copy.subtitle.replace("{email}", details.email);

//   return (
//     <AuthLayout
//       headingId="send-otp-heading"
//       kicker={copy.kicker}
//       title={copy.title}
//       subtitle={subtitle}
//     >
//       {toast && (
//         <div className="fixed right-4 top-4 z-50">
//           <Toast
//             message={toast.message}
//             type={toast.type}
//             onClose={() => setToast(null)}
//           />
//         </div>
//       )}

//       <div className="mx-auto max-w-md">
//         <div className="mb-4 rounded-xl border border-orange-100 bg-white px-4 py-3 text-center">
//           <p className="text-xs font-semibold uppercase tracking-widest text-orange-500">
//             OTP sent to
//           </p>
//           <p className="mt-1 break-all text-sm font-bold text-slate-900">
//             {details.email}
//           </p>
//         </div>

//         <div className="mt-5 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
//           <Clock3 className="h-4 w-4 text-orange-500" />
//           {expiryRemaining === 0
//             ? "Code expired — request a new one"
//             : `Code expires in ${formatTimer(expiryRemaining)}`}
//         </div>

//         <button
//           type="button"
//           onClick={handleSendOtp}
//           disabled={isLoading}
//           className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none"
//         >
//           {isLoading ? (
//             <Loader2 className="h-4 w-4 animate-spin" />
//           ) : (
//             <ArrowRight className="h-4 w-4" />
//           )}
//           {isLoading ? "Sending..." : "Send OTP"}
//         </button>

//         <div className="mt-5 flex flex-col gap-3 border-t border-orange-50 pt-5 sm:flex-row sm:items-center sm:justify-between">
//           <button
//             type="button"
//             onClick={handleResend}
//             disabled={effectiveResendRemaining > 0 || isLoading}
//             className="inline-flex items-center justify-center gap-2 text-sm font-bold text-orange-600 transition hover:text-orange-700 disabled:cursor-not-allowed disabled:text-slate-400"
//           >
//             {isLoading ? (
//               <Loader2 className="h-4 w-4 animate-spin" />
//             ) : (
//               <RefreshCw className="h-4 w-4" />
//             )}
//             {isLoading
//               ? "Generating..."
//               : effectiveResendRemaining > 0
//                 ? `Resend in ${formatTimer(effectiveResendRemaining)}`
//                 : "Resend OTP"}
//           </button>
//           <Link
//             to="/signup"
//             className="inline-flex items-center justify-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-orange-600"
//           >
//             <ArrowLeft className="h-4 w-4" />
//             Back to details
//           </Link>
//         </div>
//       </div>
//     </AuthLayout>
//   );
// };

// export default SendOtpPage;
import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Clock3,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { AuthLayout } from "../components/auth";
import Toast from "../components/ui/Toast";
import useCountdown from "../hooks/useCountdown";
import {
  formatTimer,
  loadOtpTimers,
  loadSignupDetails,
  loadSignupOutcome,
  OTP_LIFETIME_SECONDS,
  RESEND_SECONDS,
  startOtpTimers,
} from "../utils/signupSession";
import { sendOtp, toApiError } from "../services/authApi";

type ToastState = { type: "success" | "error"; message: string } | null;

const TOAST_DURATION_MS = 2000;

const SendOtpPage = () => {
  const details = loadSignupDetails();
  const outcome = loadSignupOutcome();

  // On arrival, reuse the timers persisted by SignupPage, or start a
  // fresh set if the user landed here without going through signup
  // (e.g. deep link). The OTP code itself is never displayed — it was
  // emailed by the backend.
  const [timers, setTimers] = useState(
    () =>
      loadOtpTimers() ??
      (details ? startOtpTimers(details.email) : null),
  );
  const [isLoading, setIsLoading] = useState(false);
  // True only after the backend has actually accepted a send-otp request.
  // (Signup only stages the account; it does NOT send an OTP.)
  const [otpSent, setOtpSent] = useState(false);
  // 429 cooldown from the backend: when set, the resend button is disabled
  // and a countdown is shown.
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);

  const resendRemaining = useCountdown(
    timers?.resendAvailableAt ?? null,
    RESEND_SECONDS,
  );
  const expiryRemaining = useCountdown(
    timers?.expiresAt ?? null,
    OTP_LIFETIME_SECONDS,
  );
  const cooldownRemaining = useCountdown(cooldownUntil, undefined);
  const navigate = useNavigate();
  const [toast, setToast] = useState<ToastState>(null);

  const showToast = (next: ToastState) => {
    setToast(next);
    // Errors stay longer so the user can actually read them.
    window.setTimeout(
      () => setToast(null),
      next?.type === "error" ? 6000 : TOAST_DURATION_MS,
    );
  };

  if (!details || !timers) {
    return <Navigate to="/signup" replace />;
  }

  // Effective resend gate: whichever timer is longer wins.
  const effectiveResendRemaining = Math.max(
    resendRemaining,
    cooldownRemaining,
  );

  const handleResend = async () => {
    if (effectiveResendRemaining > 0 || isLoading) return;
    setIsLoading(true);
    try {
      // Request a fresh OTP from the backend. The code is emailed;
      // the UI only shows timers, never the code itself.
      await sendOtp(details.email);
      setTimers(startOtpTimers(details.email));
      setOtpSent(true);
      showToast({ type: "success", message: "OTP sent successfully!" });
    } catch (err: unknown) {
      const apiErr = toApiError(err);
      if (apiErr.status === 429) {
        // Server-side cooldown → respect it, show the timer.
        const seconds = apiErr.retryAfterSeconds ?? RESEND_SECONDS;
        setCooldownUntil(Date.now() + seconds * 1000);
        showToast({
          type: "error",
          message: apiErr.message || "Please wait before resending.",
        });
      } else {
        showToast({
          type: "error",
          message:
            apiErr.message || "Could not send OTP. Please try again.",
        });
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendOtp = async () => {
    if (isLoading) return;
    setIsLoading(true);
    try {
      await sendOtp(details.email);
      setTimers(startOtpTimers(details.email));
      setOtpSent(true);
      showToast({
        type: "success",
        message: "OTP sent! Check your inbox (and spam folder).",
      });
      // Move on ONLY when the OTP was really sent.
      window.setTimeout(() => {
        navigate("/signup/verify-otp");
      }, TOAST_DURATION_MS);
    } catch (err: unknown) {
      const apiErr = toApiError(err);
      if (apiErr.status === 429) {
        // A code was requested moments ago, so it is still valid: show the
        // cooldown and let the user continue to the verify step.
        const seconds = apiErr.retryAfterSeconds ?? RESEND_SECONDS;
        setCooldownUntil(Date.now() + seconds * 1000);
        setOtpSent(true);
        showToast({
          type: "error",
          message: apiErr.message || "Please wait before resending.",
        });
        window.setTimeout(() => {
          navigate("/signup/verify-otp");
        }, TOAST_DURATION_MS * 2);
      } else {
        // Real failure (e.g. email service down): stay on this page so the
        // error message stays visible. Do NOT navigate.
        showToast({
          type: "error",
          message:
            apiErr.message || "Could not send OTP. Please try again.",
        });
      }
    } finally {
      setIsLoading(false);
    }
  };

  const copy =
    outcome === "resumed"
      ? {
          kicker: "Step 2 of 3",
          title: "Verify your email",
          subtitle:
            "Your account was found without a verified email. Click Send OTP to get a code at {email}.",
        }
      : {
          kicker: "Step 2 of 3",
          title: "Verify your email",
          subtitle:
            "Click Send OTP and we will email a 6-digit code to {email}.",
        };

  const subtitle = copy.subtitle.replace("{email}", details.email);

  return (
    <AuthLayout
      headingId="send-otp-heading"
      kicker={copy.kicker}
      title={copy.title}
      subtitle={subtitle}
    >
      {toast && (
        <div className="fixed right-4 top-4 z-50">
          <Toast
            message={toast.message}
            type={toast.type}
            onClose={() => setToast(null)}
          />
        </div>
      )}

      <div className="mx-auto max-w-md">
        <div className="mb-4 rounded-xl border border-orange-100 bg-white px-4 py-3 text-center">
          <p className="text-xs font-semibold uppercase tracking-widest text-orange-500">
            {otpSent ? "OTP sent to" : "OTP will be sent to"}
          </p>
          <p className="mt-1 break-all text-sm font-bold text-slate-900">
            {details.email}
          </p>
        </div>

        {otpSent && (
          <div className="mt-5 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
            <Clock3 className="h-4 w-4 text-orange-500" />
            {expiryRemaining === 0
              ? "Code expired — request a new one"
              : `Code expires in ${formatTimer(expiryRemaining)}`}
          </div>
        )}

        <button
          type="button"
          onClick={handleSendOtp}
          disabled={isLoading}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-300 disabled:cursor-not-allowed disabled:bg-orange-300 disabled:shadow-none"
        >
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ArrowRight className="h-4 w-4" />
          )}
          {isLoading ? "Sending..." : "Send OTP"}
        </button>

        <div className="mt-5 flex flex-col gap-3 border-t border-orange-50 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={handleResend}
            disabled={effectiveResendRemaining > 0 || isLoading}
            className="inline-flex items-center justify-center gap-2 text-sm font-bold text-orange-600 transition hover:text-orange-700 disabled:cursor-not-allowed disabled:text-slate-400"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            {isLoading
              ? "Generating..."
              : effectiveResendRemaining > 0
                ? `Resend in ${formatTimer(effectiveResendRemaining)}`
                : "Resend OTP"}
          </button>
          <Link
            to="/signup"
            className="inline-flex items-center justify-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-orange-600"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to details
          </Link>
        </div>
      </div>
    </AuthLayout>
  );
};

export default SendOtpPage;