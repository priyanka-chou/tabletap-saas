/**
 * AppError — application-level error with an HTTP status code.
 *
 * Subclasses and instances carry a `status` property that the global
 * error middleware reads to pick the correct HTTP response code.
 */
export class AppError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AppError";
    this.status = status;
    Error.captureStackTrace(this, this.constructor);
  }
}
