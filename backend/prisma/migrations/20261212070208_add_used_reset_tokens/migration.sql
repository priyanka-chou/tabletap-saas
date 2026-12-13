-- CreateTable: consumed password-reset tokens (SHA-256 hash of the JWT).
-- Additive only: creates the new used_reset_tokens table; no existing
-- table or row is altered. Consumed-token records are kept permanently
-- in a table the forgot-password OTP cleanup never touches, so a used
-- reset token stays unusable even after later reset flows.
-- Rollback: DROP TABLE "used_reset_tokens";
CREATE TABLE "used_reset_tokens" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "used_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "used_reset_tokens_tokenHash_key" ON "used_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "used_reset_tokens_email_idx" ON "used_reset_tokens"("email");
