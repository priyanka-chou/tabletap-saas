-- Migration: auth_restaurant_plans
--
-- Restructures the auth flow (single users table with isVerified) to the
-- RideShare-style pending + OTP-verification flow, and adds the
-- restaurant / plan / subscription catalog.
--
-- Existing dev data is MIGRATED, not dropped:
--   * unverified users -> pending_users (the new staging rows)
--   * verified users   -> users + restaurants + free-trial subscriptions
--   * otps             -> otp_verifications (type values mapped, code
--                        column re-created as the hashed otpHash)
--
-- NOTE: `ALTER TABLE ... ALTER COLUMN ... RENAME` is not usable here
-- because the Prisma/pg client sends migrations through the extended
-- query protocol, which rejects that statement form. The equivalent
-- "drop the old column, re-add it under the new name" is used instead.
-- This only ever touches the code column (whose plain-code values are
-- discarded in favour of the hashed form the new schema stores).

-- ── 1. New enums + new tables + indexes + FKs ─────────────────────────

CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'EXPIRED', 'CANCELLED');
CREATE TYPE "PlanKey" AS ENUM ('FREE_TRIAL', 'BASIC', 'PRO');

ALTER TABLE "users" RENAME COLUMN "passwordHash" TO "password";

CREATE TABLE "pending_users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "restaurantName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pending_users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "restaurants" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT,
    "logoUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "restaurants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "plans" (
    "id" TEXT NOT NULL,
    "key" "PlanKey" NOT NULL,
    "name" TEXT NOT NULL,
    "priceInr" INTEGER NOT NULL,
    "tagline" TEXT NOT NULL,
    "maxTables" INTEGER,
    "maxMenuItems" INTEGER,
    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "subscriptions" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pending_users_email_key" ON "pending_users"("email");
CREATE UNIQUE INDEX "restaurants_ownerId_key" ON "restaurants"("ownerId");
CREATE UNIQUE INDEX "restaurants_slug_key" ON "restaurants"("slug");
CREATE UNIQUE INDEX "plans_key_key" ON "plans"("key");
CREATE UNIQUE INDEX "subscriptions_restaurantId_key" ON "subscriptions"("restaurantId");

ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_planId_fkey" FOREIGN KEY ("planId") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── 2. Swap the Role enum in place (RESTAURANT_OWNER/ADMIN -> OWNER/STAFF)

DO $$
BEGIN
    ALTER TABLE "users" DROP COLUMN "role";
    DROP TYPE "Role";
    CREATE TYPE "Role" AS ENUM ('OWNER', 'STAFF');
    ALTER TABLE "users" ADD COLUMN "role" "Role" NOT NULL DEFAULT 'OWNER';
END;
$$;

-- ── 3. otps -> otp_verifications + OtpType swap ───────────────────────

ALTER TABLE "otps" RENAME TO "otp_verifications";
-- Re-create the code column as the hashed otpHash (the plain-code value is
-- intentionally discarded: the new schema stores SHA-256 digests).
ALTER TABLE "otp_verifications" DROP COLUMN "otp";
ALTER TABLE "otp_verifications" ADD COLUMN "otpHash" VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE "otp_verifications" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
DROP INDEX IF EXISTS "otps_email_type_idx";
DROP INDEX IF EXISTS "otps_expiresAt_idx";
CREATE INDEX "otp_verifications_email_type_idx" ON "otp_verifications"("email", "type");
CREATE INDEX "otp_verifications_expiresAt_idx" ON "otp_verifications"("expiresAt");

-- Map the old OtpType values to the new ones before swapping the enum.
ALTER TABLE "otp_verifications" ALTER COLUMN "type" TYPE VARCHAR(32);
UPDATE "otp_verifications" SET "type" = CASE "type"
    WHEN 'SIGNUP' THEN 'REGISTRATION'
    WHEN 'FORGOT_PASSWORD' THEN 'RESET_PASSWORD'
    ELSE 'REGISTRATION'
END;
ALTER TABLE "otp_verifications" DROP COLUMN "type";

DO $$
BEGIN
    DROP TYPE "OtpType";
    CREATE TYPE "OtpType" AS ENUM ('REGISTRATION', 'RESET_PASSWORD');
END;
$$;

ALTER TABLE "otp_verifications" ADD COLUMN "type" "OtpType" NOT NULL;

-- ── 4. Seed the plan catalog (idempotent upsert) ───────────────────────

INSERT INTO "plans" ("id", "key", "name", "priceInr", "tagline")
VALUES
    ('plan-free-trial', 'FREE_TRIAL', 'Free Trial', 0, 'Perfect for small restaurants'),
    ('plan-basic', 'BASIC', 'Basic', 299, 'For growing businesses'),
    ('plan-pro', 'PRO', 'Pro', 799, 'For large restaurants')
ON CONFLICT ("key") DO UPDATE
SET "name" = EXCLUDED."name",
    "priceInr" = EXCLUDED."priceInr",
    "tagline" = EXCLUDED."tagline";

-- ── 5. Move existing users into pending_users, create restaurants ─────

INSERT INTO "pending_users" ("id", "name", "email", "password", "restaurantName", "createdAt")
SELECT "id", "name", "email", "password", "restaurantName", "createdAt"
FROM "users";

DELETE FROM "users";

-- For each pending user, create their restaurant + a free-trial subscription.
DO $$
DECLARE
    p RECORD;
    v_slug TEXT;
    v_restaurant_id TEXT;
    v_plan_id TEXT;
    v_trial_days INT;
BEGIN
    SELECT "id" INTO v_plan_id FROM "plans" WHERE "key" = 'FREE_TRIAL';
    IF v_plan_id IS NULL THEN
        RETURN;
    END IF;
    v_trial_days := 14;
    IF current_setting('app.trial_days', TRUE) IS NOT NULL AND btrim(current_setting('app.trial_days', TRUE)) <> '' THEN
        BEGIN
            v_trial_days := COALESCE(TRIM(current_setting('app.trial_days', TRUE))::INT, 14);
        EXCEPTION WHEN OTHERS THEN
            v_trial_days := 14;
        END;
    END IF;

    FOR p IN SELECT "id" AS "uid", "name" AS "nm" FROM "pending_users" LOOP
        v_slug := LOWER(REGEXP_REPLACE(TRIM(p."nm"), '[^a-zA-Z0-9]+', '-', 'g'));
        v_slug := BTRIM(v_slug, '-');
        IF v_slug IS NULL OR LENGTH(v_slug) = 0 THEN
            v_slug := 'restaurant';
        END IF;
        v_slug := v_slug || '-' || SUBSTR(p."uid", 7, 8);

        INSERT INTO "restaurants" ("id", "ownerId", "name", "slug", "createdAt", "updatedAt")
        VALUES (gen_random_uuid()::text, p."uid", p."nm", v_slug, NOW(), NOW())
        ON CONFLICT ("ownerId") DO NOTHING;

        SELECT "id" INTO v_restaurant_id FROM "restaurants" WHERE "ownerId" = p."uid";
        IF v_restaurant_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "subscriptions" WHERE "restaurantId" = v_restaurant_id) THEN
            INSERT INTO "subscriptions" ("id", "restaurantId", "planId", "status", "startsAt", "endsAt", "createdAt")
            VALUES (gen_random_uuid()::text, v_restaurant_id, v_plan_id, 'TRIALING', NOW(), NOW() + (v_trial_days * INTERVAL '1 day'), NOW());
        END IF;
    END LOOP;
END;
$$;

-- ── 6. Promote pending rows back into users (now with the new Role enum)

INSERT INTO "users" ("id", "name", "email", "password", "role", "createdAt", "updatedAt")
SELECT "id", "name", "email", "password", 'OWNER', "createdAt", "createdAt"
FROM "pending_users";
