import { createHash, randomBytes } from "node:crypto";

/**
 * Customer order-tracking tokens.
 *
 * A tracking token is a bearer capability: whoever holds it can read the
 * public-safe status of exactly one order. It is therefore generated from a
 * CSPRNG (32 random bytes = 256 bits) and only its SHA-256 digest is stored in
 * the database. The raw token is returned once, at public order creation, and
 * must never be logged or persisted.
 *
 * The base64url encoding of 32 bytes is always exactly 43 characters.
 */

const TRACKING_TOKEN_BYTES = 32;
const TRACKING_TOKEN_LENGTH = 43;
const TRACKING_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface GeneratedOrderTrackingToken {
  /** The raw capability returned to the customer exactly once. */
  token: string;
  /** The SHA-256 hex digest persisted on the order. */
  hash: string;
}

/** Hash a raw tracking token with SHA-256 (64-char lowercase hex). */
export function hashOrderTrackingToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Generate a fresh high-entropy tracking token and its storage hash. */
export function generateOrderTrackingToken(): GeneratedOrderTrackingToken {
  const token = randomBytes(TRACKING_TOKEN_BYTES).toString("base64url");
  return { token, hash: hashOrderTrackingToken(token) };
}

/**
 * Validate the shape of a raw tracking token before any database lookup.
 * A malformed value can never match a stored hash, so callers should treat a
 * false result as an unknown token (404) rather than a validation error.
 */
export function isValidOrderTrackingTokenFormat(
  token: unknown,
): token is string {
  return (
    typeof token === "string" &&
    token.length === TRACKING_TOKEN_LENGTH &&
    TRACKING_TOKEN_PATTERN.test(token)
  );
}
