import type { NextFunction, Request, Response } from "express";

/**
 * Wraps an async route handler so that rejected Promises are forwarded
 * to the Express error-handling middleware instead of being swallowed.
 *
 * Usage:
 *   router.post("/signup", asyncHandler(async (req, res, next) => { ... }))
 *
 * Controllers use this so they never need their own try/catch blocks.
 */
export function asyncHandler<
  Fn extends (req: Request, res: Response, next: NextFunction) => Promise<void>,
>(fn: Fn) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}
