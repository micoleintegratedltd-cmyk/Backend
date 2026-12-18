-- CreateEnum
CREATE TYPE "jobs"."EarlyPayoutStatus" AS ENUM ('requested', 'released', 'declined', 'withdrawn');

-- AlterTable
ALTER TABLE "subscriptions"."subscriptions" ADD COLUMN     "account_manager_id" UUID;

-- CreateTable
CREATE TABLE "jobs"."early_payouts" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "jobs"."EarlyPayoutStatus" NOT NULL DEFAULT 'requested',
    "decline_note" TEXT,
    "responded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "early_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "early_payouts_job_id_created_at_idx" ON "jobs"."early_payouts"("job_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "early_payouts_one_open_per_job" ON "jobs"."early_payouts"("job_id") WHERE (status = 'requested'::jobs."EarlyPayoutStatus");

