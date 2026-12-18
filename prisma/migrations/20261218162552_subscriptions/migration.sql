-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "subscriptions";

-- CreateEnum
CREATE TYPE "businesses"."BusinessPlan" AS ENUM ('free', 'premium', 'plus');

-- CreateEnum
CREATE TYPE "subscriptions"."PlanCode" AS ENUM ('free', 'premium', 'plus');

-- CreateEnum
CREATE TYPE "subscriptions"."BillingInterval" AS ENUM ('monthly', 'yearly');

-- CreateEnum
CREATE TYPE "subscriptions"."SubscriptionStatus" AS ENUM ('active', 'grace', 'ended');

-- CreateEnum
CREATE TYPE "subscriptions"."InvoiceKind" AS ENUM ('new', 'renewal');

-- CreateEnum
CREATE TYPE "subscriptions"."InvoiceStatus" AS ENUM ('open', 'paid', 'void');

-- AlterEnum
ALTER TYPE "payments"."PaymentPurpose" ADD VALUE 'subscription';

-- AlterTable
ALTER TABLE "businesses"."businesses" ADD COLUMN     "plan" "businesses"."BusinessPlan" NOT NULL DEFAULT 'free';

-- AlterTable
ALTER TABLE "discovery"."provider_listings" ADD COLUMN     "plan" TEXT NOT NULL DEFAULT 'free';

-- AlterTable
ALTER TABLE "payments"."card_refunds" ALTER COLUMN "job_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "payments"."payments" ADD COLUMN     "invoice_id" UUID,
ALTER COLUMN "job_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "subscriptions"."plans" (
    "code" "subscriptions"."PlanCode" NOT NULL,
    "monthly_kobo" BIGINT NOT NULL,
    "yearly_discount_percent" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "subscriptions"."subscriptions" (
    "owner_id" UUID NOT NULL,
    "plan" "subscriptions"."PlanCode" NOT NULL,
    "interval" "subscriptions"."BillingInterval" NOT NULL,
    "status" "subscriptions"."SubscriptionStatus" NOT NULL,
    "current_period_start" TIMESTAMPTZ(6) NOT NULL,
    "current_period_end" TIMESTAMPTZ(6) NOT NULL,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "grace_ends_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("owner_id")
);

-- CreateTable
CREATE TABLE "subscriptions"."invoices" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "plan" "subscriptions"."PlanCode" NOT NULL,
    "interval" "subscriptions"."BillingInterval" NOT NULL,
    "kind" "subscriptions"."InvoiceKind" NOT NULL,
    "price_kobo" BIGINT NOT NULL,
    "credit_kobo" BIGINT NOT NULL DEFAULT 0,
    "amount_kobo" BIGINT NOT NULL,
    "status" "subscriptions"."InvoiceStatus" NOT NULL DEFAULT 'open',
    "payment_id" UUID,
    "period_start" TIMESTAMPTZ(6),
    "period_end" TIMESTAMPTZ(6),
    "due_at" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions"."lead_usage" (
    "owner_id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "lead_usage_pkey" PRIMARY KEY ("owner_id","month")
);

-- CreateIndex
CREATE INDEX "subscriptions_status_current_period_end_idx" ON "subscriptions"."subscriptions"("status", "current_period_end");

-- CreateIndex
CREATE INDEX "invoices_owner_id_created_at_idx" ON "subscriptions"."invoices"("owner_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payments_invoice_id_idx" ON "payments"."payments"("invoice_id");


-- A payment is for a job or for an invoice, never both and never neither.
ALTER TABLE "payments"."payments" ADD CONSTRAINT "payments_job_or_invoice"
  CHECK (("job_id" IS NULL) <> ("invoice_id" IS NULL));

-- At most one unpaid invoice per business, so two checkouts can't both be paid.
CREATE UNIQUE INDEX "invoices_one_open_per_owner" ON "subscriptions"."invoices"("owner_id") WHERE "status" = 'open';

-- Starting prices: Free, Business Premium at ₦15,000 and Business Plus at ₦35,000 a month, with yearly 15% off.
INSERT INTO "subscriptions"."plans" ("code", "monthly_kobo", "yearly_discount_percent") VALUES
  ('free', 0, 0),
  ('premium', 1500000, 15),
  ('plus', 3500000, 15);
