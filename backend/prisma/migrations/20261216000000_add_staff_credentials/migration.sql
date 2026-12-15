-- AlterTable: staff login credentials + revocation version (Phase 17).
-- Additive only: passwordHash is nullable (existing staff directory
-- records stay intact and simply cannot log in until the owner sets a
-- password); tokenVersion backfills existing rows to 1.
-- Rollback: ALTER TABLE "staff" DROP COLUMN "passwordHash";
--           ALTER TABLE "staff" DROP COLUMN "tokenVersion";
ALTER TABLE "staff" ADD COLUMN "passwordHash" TEXT;
ALTER TABLE "staff" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 1;
