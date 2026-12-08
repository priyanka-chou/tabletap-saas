-- Add the customer order-tracking capability.
--
-- Only the SHA-256 hex digest of the tracking token is stored; the raw token is
-- returned to the customer once, at public order creation, and never persisted.
-- The column is nullable so existing orders are untouched (they simply have no
-- tracking link). The unique index backs the token lookup and rejects duplicate
-- hashes, which cannot occur for 256-bit random tokens in practice.
ALTER TABLE "orders" ADD COLUMN "trackingTokenHash" VARCHAR(64);

CREATE UNIQUE INDEX "orders_trackingTokenHash_key"
ON "orders"("trackingTokenHash");
