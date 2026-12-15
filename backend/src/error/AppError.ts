/**
 * AppError — application-level error with an HTTP status code.
 *
 * Subclasses and instances carry a `status` property that the global
 * error middleware reads to pick the correct HTTP response code.
 */
export class AppError extends Error {
  public readonly status: number;
  /**
   * Optional stable machine-readable error code (e.g. "PLAN_LIMIT_REACHED").
   * Additive only: when present the error middleware includes it in the
   * JSON envelope; existing clients that ignore unknown fields are unaffected.
   */
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    Error.captureStackTrace(this, this.constructor);
  }
}
