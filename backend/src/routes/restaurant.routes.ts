import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import {
  getMyRestaurantHandler,
  updateMyRestaurantHandler,
} from "../controllers/restaurant.controller.js";
import {
  getRestaurantSettingsHandler,
  updateRestaurantSettingsHandler,
} from "../controllers/settings.controller.js";
import {
  validateUpdateRestaurant,
  validateRestaurantSettings,
} from "../validations/restaurant.validation.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requireRole } from "../middlewares/requireRole.js";

const restaurantRouter = Router();

// ─── Validation middleware factory ──────────────────────────────────────

/**
 * Build an Express validation middleware from a pure validate function.
 * The factory runs the validator, rewrites `req.body` with the
 * normalised result, and forwards any thrown error to the global error
 * middleware.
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

restaurantRouter.get(
  "/me",
  authenticate,
  getMyRestaurantHandler,
);
restaurantRouter.put(
  "/me",
  authenticate,
  requireRole("OWNER"),
  validateRequest(validateUpdateRestaurant),
  updateMyRestaurantHandler,
);

// Settings (JSON columns on the Restaurant row)
restaurantRouter.get(
  "/me/settings",
  authenticate,
  requireRole("OWNER", "MANAGER"),
  getRestaurantSettingsHandler,
);
restaurantRouter.put(
  "/me/settings",
  authenticate,
  requireRole("OWNER"),
  validateRequest(validateRestaurantSettings),
  updateRestaurantSettingsHandler,
);

export default restaurantRouter;
