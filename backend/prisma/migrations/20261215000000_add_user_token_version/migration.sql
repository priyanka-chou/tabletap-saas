-- AlterTable: users.tokenVersion for JWT session revocation (Phase 16).
-- Additive only: adds the column with DEFAULT 1, backfilling existing
-- rows to version 1. Existing sessions keep working under the
-- backward-compatible rule (a JWT without a `tv` claim is treated as
-- version 1) until they expire (max 1 day) or the version is bumped.
-- Incrementing tokenVersion (password reset, logout) revokes every
-- previously issued token for that user immediately.
-- Rollback: ALTER TABLE "users" DROP COLUMN "tokenVersion";
ALTER TABLE "users" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 1;
