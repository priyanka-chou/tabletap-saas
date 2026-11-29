-- AlterTable: add QR + enable/disable fields to tables
ALTER TABLE "tables"
  ADD COLUMN "enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "qrToken" TEXT NOT NULL DEFAULT (lower(gen_random_uuid()::text));

-- The QR token is the customer-facing identifier; it must be unique across
-- all restaurants so a scan always resolves to exactly one table.
CREATE UNIQUE INDEX "tables_qrToken_key" ON "tables"("qrToken");

-- Backfill existing rows with a fresh random token. cuid()/uuid defaults are
-- evaluated at DDL time (one value per statement), so assign per-row via a
-- subquery that generates a new uuid for each table.
UPDATE "tables" SET "qrToken" = lower(gen_random_uuid()::text);
