-- ─── 1. Add the Restaurant.status column (admin suspend/enable) ────────
--
-- Every restaurant starts in the "Active" state. The super-admin panel
-- flips it to "Suspended" to block the owner from the next authenticated
-- request (the `authenticate` middleware re-checks this column on every
-- request, so a suspension takes effect immediately even though the
-- owner's JWT is still signed).
--
-- Backfill: existing rows get "Active" so an admin suspension is the only
-- way to change the state. The default applies to new inserts.
ALTER TABLE "restaurants"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'Active';

-- ─── 2. Add the Order.orderKey column (idempotent order creation) ───────
--
-- A client-minted high-entropy token that the backend enforces uniquely.
-- A repeated request with the same key resolves to the already-created
-- order instead of duplicating it (a double-tap on "Place Order" never
-- produces two rows).
--
-- Step 1: add the column as nullable so the backfill below can run on a
-- DB with existing orders (a fresh DB has no rows to backfill, so this
-- step is a no-op there).
ALTER TABLE "orders"
  ADD COLUMN "orderKey" TEXT;

-- Step 2: backfill existing rows with a deterministic, unique legacy key.
-- The format "legacy-<orderId>" is:
--   - deterministic (re-running the migration is a no-op — the WHERE
--     clause skips already-filled rows)
--   - unique (the orders.id column is the PK, so two different orders
--     can never share the same orderId)
--   - distinguishable from a client-minted 32-hex-char key (the "legacy-"
--     prefix is not a valid hex string, so a future client can never
--     accidentally collide with a legacy row)
UPDATE "orders"
SET "orderKey" = 'legacy-' || "id"
WHERE "orderKey" IS NULL;

-- Step 3: enforce NOT NULL + UNIQUE on the column. A fresh DB (zero rows)
-- passes both constraints trivially; an existing DB is guaranteed to have
-- every row filled by Step 2 before this runs.
ALTER TABLE "orders"
  ALTER COLUMN "orderKey" SET NOT NULL;

CREATE UNIQUE INDEX "orders_orderKey_key" ON "orders"("orderKey");
