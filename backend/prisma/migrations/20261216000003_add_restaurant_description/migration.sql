-- AlterTable: restaurants.description (Phase 20).
-- Additive only: nullable column, existing rows backfilled to NULL
-- (no description). No existing column or row is altered.
-- Rollback: ALTER TABLE "restaurants" DROP COLUMN "description";
ALTER TABLE "restaurants" ADD COLUMN "description" TEXT;
