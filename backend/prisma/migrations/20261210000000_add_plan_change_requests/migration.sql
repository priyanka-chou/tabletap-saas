-- Migration: add_plan_change_requests
--
-- Adds the plan_change_requests table used by the manual plan-activation
-- workflow. A restaurant owner records a request (plan + optional payment
-- reference) in PENDING state; only the super admin can approve it (which
-- activates the subscription) or reject it. No payment is processed by
-- TableTap -- the reference is free-text evidence the operator verifies
-- externally (cash / bank transfer).
--
-- Idempotency is not required here; this runs once on each deployment via
-- `prisma migrate deploy`.

-- ── 1. New enum ─────────────────────────────────────────────────────────

CREATE TYPE "PlanChangeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- ── 2. plan_change_requests table ───────────────────────────────────────

CREATE TABLE "plan_change_requests" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "paymentReference" TEXT,
    "status" "PlanChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "adminNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "plan_change_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "plan_change_requests_restaurantId_idx" ON "plan_change_requests"("restaurantId");
CREATE INDEX "plan_change_requests_status_idx" ON "plan_change_requests"("status");

ALTER TABLE "plan_change_requests" ADD CONSTRAINT "plan_change_requests_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "plan_change_requests" ADD CONSTRAINT "plan_change_requests_planId_fkey" FOREIGN KEY ("planId") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
