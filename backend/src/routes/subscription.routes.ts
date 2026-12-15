import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import {
  listPlansHandler,
  getMySubscriptionHandler,
  changeSubscriptionHandler,
  requestPlanChangeHandler,
  getMyPlanChangeRequestsHandler,
} from "../controllers/subscription.controller.js";
import { validateChangeSubscription, validatePlanChangeRequest } from "../validations/restaurant.validation.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requireRole } from "../middlewares/requireRole.js";

const subscriptionRouter = Router();

// ─── Validation middleware factory ──────────────────────────────────────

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

subscriptionRouter.get("/plans", listPlansHandler);
// Phase 17 RBAC: billing view OWNER/MANAGER; plan-change creation OWNER.
subscriptionRouter.get(
  "/subscription",
  authenticate,
  requireRole("OWNER", "MANAGER"),
  getMySubscriptionHandler,
);
subscriptionRouter.get(
  "/subscription/requests",
  authenticate,
  requireRole("OWNER", "MANAGER"),
  getMyPlanChangeRequestsHandler,
);
subscriptionRouter.post(
  "/subscription/change",
  authenticate,
  requireRole("OWNER"),
  validateRequest(validateChangeSubscription),
  changeSubscriptionHandler,
);
subscriptionRouter.post(
  "/subscription/request-change",
  authenticate,
  requireRole("OWNER"),
  validateRequest(validatePlanChangeRequest),
  requestPlanChangeHandler,
);

export default subscriptionRouter;
