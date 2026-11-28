import type { Response } from "express";

/**
 * Standard success envelope used by every controller.
 *
 * Produces `{ success: true, message, data }` where `data` defaults to
 * `null` when omitted. Controllers call this instead of writing
 * `res.status(...).json(...)` directly so the response shape stays
 * consistent across the API.
 */
export function successResponse(
  res: Response,
  statusCode: number,
  message: string,
  data: unknown = null,
): void {
  res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}
