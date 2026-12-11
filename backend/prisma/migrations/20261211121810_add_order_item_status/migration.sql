-- AlterTable: add per-item cancellation state to order_items.
-- Additive only: existing rows backfill to 'Active' via the column
-- default; no rows are deleted or rewritten. Rollback: drop the column.
ALTER TABLE "order_items" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'Active';
