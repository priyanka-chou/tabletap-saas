import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import {
  register,
  sendOtp,
  verifyOtpHandler,
  login,
  getCurrentUserHandler,
  forgotPasswordHandler,
  verifyResetOtpHandler,
  resetPasswordHandler,
  logout,
} from "../controllers/auth.controller.js";
import {
  validateSignup,
  validateSendOtp,
  validateVerifyOtp,
  validateLogin,
  validateForgotPassword,
  validateVerifyResetOtp,
  validateResetPassword,
} from "../validations/auth.validation.js";
import { authenticate } from "../middlewares/authenticate.js";
import { resetTokenMiddleware } from "../middlewares/resetToken.middleware.js";

const authRouter = Router();

// ─── Validation middleware factory ──────────────────────────────────────

/**
 * Build an Express validation middleware from a pure validate function.
 *
 * The factory runs the validator, rewrites `req.body` with the
 * normalised result, and forwards any thrown error to the global error
 * middleware. This keeps each route declaration to a single line.
 */
function validateRequest<
  Input,
  Output,
>(fn: (body: unknown) => Output): (
  req: Request,
  res: Response,
  next: NextFunction,
) => void {
  return (req, _res, next) => {
    try {
      (req as { body: Input }).body = fn(req.body) as unknown as Input;
      next();
    } catch (error) {
      next(error);
    }
  };
}

// ─── Routes ──────────────────────────────────────────────────────────────

authRouter.post("/signup", validateRequest(validateSignup), register);
authRouter.post("/send-otp", validateRequest(validateSendOtp), sendOtp);
authRouter.post("/verify-otp", validateRequest(validateVerifyOtp), verifyOtpHandler);
authRouter.post("/login", validateRequest(validateLogin), login);
authRouter.get("/me", authenticate, getCurrentUserHandler);

// ─── Password-reset flow ────────────────────────────────────────────────

authRouter.post(
  "/forgot-password",
  validateRequest(validateForgotPassword),
  forgotPasswordHandler,
);
authRouter.post(
  "/verify-reset-otp",
  validateRequest(validateVerifyResetOtp),
  verifyResetOtpHandler,
);
authRouter.post(
  "/reset-password",
  validateRequest(validateResetPassword),
  resetTokenMiddleware,
  resetPasswordHandler,
);

// ─── Logout ──────────────────────────────────────────────────────────────

// Authenticated (Phase 16): logout revokes all sessions by bumping the
// caller's tokenVersion, which requires a verified identity first.
authRouter.post("/logout", authenticate, logout);

export default authRouter;
