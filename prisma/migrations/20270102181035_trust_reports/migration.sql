-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "trust";

-- CreateEnum
CREATE TYPE "trust"."ReportTargetType" AS ENUM ('message', 'review', 'product_review', 'store_review', 'provider', 'business_service', 'product', 'account');

-- CreateEnum
CREATE TYPE "trust"."ReportReason" AS ENUM ('spam', 'scam', 'abusive', 'fake_or_misleading', 'off_platform_payment', 'no_show', 'other');

-- CreateEnum
CREATE TYPE "trust"."TrustCaseKind" AS ENUM ('report', 'fraud_alert');

-- CreateEnum
CREATE TYPE "trust"."FraudSignal" AS ENUM ('same_bank_account', 'same_id_number', 'same_device', 'many_reports');

-- CreateEnum
CREATE TYPE "trust"."TrustCaseStatus" AS ENUM ('open', 'watching', 'escalated', 'closed');

-- CreateEnum
CREATE TYPE "trust"."TrustOutcome" AS ENUM ('dismissed', 'restricted', 'content_removed');

-- AlterTable
ALTER TABLE "messaging"."messages" ADD COLUMN     "removed_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "orders"."product_reviews" ADD COLUMN     "hidden_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "orders"."vendor_reviews" ADD COLUMN     "hidden_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "reviews"."reviews" ADD COLUMN     "hidden_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "trust"."trust_cases" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "kind" "trust"."TrustCaseKind" NOT NULL,
    "target_type" "trust"."ReportTargetType",
    "target_id" UUID,
    "owner_id" UUID,
    "signal" "trust"."FraudSignal",
    "signal_key" TEXT,
    "account_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "status" "trust"."TrustCaseStatus" NOT NULL DEFAULT 'open',
    "outcome" "trust"."TrustOutcome",
    "escalated_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "trust_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trust"."trust_reports" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "reason" "trust"."ReportReason" NOT NULL,
    "note_cipher" BYTEA,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "trust_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "trust_cases_number_key" ON "trust"."trust_cases"("number");

-- CreateIndex
CREATE INDEX "trust_cases_status_updated_at_idx" ON "trust"."trust_cases"("status", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "trust_cases_owner_id_created_at_idx" ON "trust"."trust_cases"("owner_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "trust_cases_one_open_per_target" ON "trust"."trust_cases"("target_type", "target_id") WHERE (status <> 'closed'::trust."TrustCaseStatus");

-- CreateIndex
CREATE UNIQUE INDEX "trust_cases_one_open_per_signal" ON "trust"."trust_cases"("signal", "signal_key") WHERE (status <> 'closed'::trust."TrustCaseStatus");

-- CreateIndex
CREATE INDEX "trust_reports_created_at_idx" ON "trust"."trust_reports"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "trust_reports_case_id_reporter_id_key" ON "trust"."trust_reports"("case_id", "reporter_id");

-- AddForeignKey
ALTER TABLE "trust"."trust_reports" ADD CONSTRAINT "trust_reports_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "trust"."trust_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

