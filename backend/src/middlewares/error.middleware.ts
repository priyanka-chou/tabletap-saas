import type { NextFunction, Request, Response } from "express";

import { AppError } from "../error/AppError.js";

/**
 * A validation error carrying an HTTP status. Thrown by the validation
 * layer so the Express error middleware can respond with the right code
 * without extra plumbing.
 */
export class ValidationError extends Error {
  readonly status = 400 as const;

  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

/**
 * Global Express error-handling middleware.
 *
 * - Known AppError instances: respond with their pre-defined HTTP status.
 * - Known ValidationError instances: respond 400.
 * - Malformed JSON bodies (body-parser entity.parse.failed): respond 400.
 * - Prisma unique-constraint errors (P2002): map to a 409 response.
 * - Prisma record-not-found errors (P2025): map to a 404 response.
 *   Thrown by the repositories' `assertBelongsToRestaurant` guards when a
 *   row is missing or belongs to another restaurant — the client sees a
 *   clean 404, never a 500.
 * - Prisma foreign-key errors (P2003): map to a 400 response. Thrown when
 *   an insert/update references a row that does not exist (e.g. a table
 *   was deleted between the caller's read and the write).
 * - Anything else: log it and respond with a generic 500. In production
 *   the message is masked so internal details never leak.
 *
 * Express invokes this only when a handler calls `next(error)` or when
 * an async handler rejects; it is registered last in the middleware chain.
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  // Known application errors with a pre-defined status.
  if (err instanceof AppError) {
    res.status(err.status).json({
      success: false,
      message: err.message,
      ...(err.code ? { code: err.code } : {}),
    });
    return;
  }

  // Validation errors thrown by the validation layer.
  if (err instanceof ValidationError) {
    res.status(400).json({
      success: false,
      message: err.message,
    });
    return;
  }

  // Malformed JSON request bodies (express.json() / body-parser): a client
  // syntax error, never a server fault. body-parser marks these SyntaxErrors
  // with `type: "entity.parse.failed"`.
  if (
    err instanceof SyntaxError &&
    (err as { type?: string }).type === "entity.parse.failed"
  ) {
    res.status(400).json({
      success: false,
      message: "Request body must be valid JSON",
    });
    return;
  }

  // Multer upload errors (menu image uploads): a too-large file or a
  // rejected file type is a client error (400), not a server fault. The
  // menu route's fileFilter also throws a plain Error for non-images.
  if (
    err instanceof Error &&
    (err.name === "MulterError" || err.message === "Only image files are allowed")
  ) {
    const code = (err as { code?: string }).code;
    res.status(400).json({
      success: false,
      message:
        code === "LIMIT_FILE_SIZE"
          ? "Image file is too large (max 5 MB)"
          : err.message,
    });
    return;
  }

  // Prisma unique-constraint violation (P2002) — duplicate email, etc.
  if (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: string }).code === "P2002"
  ) {
    const details = (err as { meta?: { target?: string[] | string } }).meta;
    res.status(409).json({
      success: false,
      message: "A record with this value already exists",
      ...(details?.target ? { field: details.target } : {}),
    });
    return;
  }

  // Prisma record-not-found on update/delete (P2025). The repositories
  // throw this with a P2025-equivalent code when a row is missing or
  // belongs to another restaurant; mapping it to 404 keeps the API
  // honest (a foreign-restaurant lookup is indistinguishable from a
  // missing row, which is intentional — prevents enumeration).
  if (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: string }).code === "P2025"
  ) {
    res.status(404).json({
      success: false,
      message: "Record not found",
    });
    return;
  }

  // Prisma foreign-key violation (P2003) — the referenced row does not
  // exist (e.g. a table was deleted between the caller's read and the
  // write). 400 is the most honest status: the request was well-formed,
  // just not currently applicable.
  if (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: string }).code === "P2003"
  ) {
    res.status(400).json({
      success: false,
      message: "Referenced record no longer exists",
    });
    return;
  }

  // Unexpected errors — log them and return a generic 500. The message is
  // masked in production so internal details never leak to the client.
  console.error("Unhandled error:", err);
  const isProduction = process.env.NODE_ENV === "production";
  res.status(500).json({
    success: false,
    message: isProduction
      ? "Internal Server Error"
      : "An internal server error occurred",
  });
}
