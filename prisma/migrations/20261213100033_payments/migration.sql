-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "payments";

-- CreateEnum
CREATE TYPE "payments"."LedgerAccountKind" AS ENUM ('escrow', 'provider_payable', 'customer_refund', 'platform_revenue', 'collections', 'disbursements');

-- CreateEnum
CREATE TYPE "payments"."PaymentPurpose" AS ENUM ('deposit', 'top_up');

-- CreateEnum
CREATE TYPE "payments"."PaymentMethod" AS ENUM ('checkout', 'bank_transfer');

-- CreateEnum
CREATE TYPE "payments"."PaymentStatus" AS ENUM ('pending', 'submitted', 'succeeded', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "payments"."PayoutPurpose" AS ENUM ('earnings', 'refund');

-- CreateEnum
CREATE TYPE "payments"."PayoutStatus" AS ENUM ('awaiting_bank_account', 'pending', 'processing', 'succeeded', 'failed');

-- CreateEnum
CREATE TYPE "payments"."RefundStatus" AS ENUM ('pending', 'processing', 'succeeded', 'moved_to_payout');

-- CreateTable
CREATE TABLE "payments"."ledger_accounts" (
    "id" UUID NOT NULL,
    "kind" "payments"."LedgerAccountKind" NOT NULL,
    "owner_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."ledger_journals" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "job_id" UUID,
    "memo" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ledger_journals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."ledger_entries" (
    "id" UUID NOT NULL,
    "journal_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."payments" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "job_id" UUID NOT NULL,
    "payer_id" UUID NOT NULL,
    "purpose" "payments"."PaymentPurpose" NOT NULL,
    "description" TEXT NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "method" "payments"."PaymentMethod",
    "status" "payments"."PaymentStatus" NOT NULL DEFAULT 'pending',
    "provider_reference" TEXT,
    "channel" TEXT,
    "receipt_key" TEXT,
    "submitted_at" TIMESTAMPTZ(6),
    "reviewed_by" UUID,
    "rejection_reason" TEXT,
    "settled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."bank_accounts" (
    "user_id" UUID NOT NULL,
    "bank_code" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number_cipher" BYTEA NOT NULL,
    "account_name_cipher" BYTEA NOT NULL,
    "last_four" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "payments"."payouts" (
    "id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "purpose" "payments"."PayoutPurpose" NOT NULL,
    "job_id" UUID,
    "payment_id" UUID,
    "amount_kobo" BIGINT NOT NULL,
    "status" "payments"."PayoutStatus" NOT NULL,
    "reference" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "bank_code" TEXT,
    "bank_name" TEXT,
    "account_number_cipher" BYTEA,
    "account_name_cipher" BYTEA,
    "last_four" TEXT,
    "last_error" TEXT,
    "next_attempt_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."card_refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "status" "payments"."RefundStatus" NOT NULL DEFAULT 'pending',
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "card_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_kind_owner_id_key" ON "payments"."ledger_accounts"("kind", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_journals_reference_key" ON "payments"."ledger_journals"("reference");

-- CreateIndex
CREATE INDEX "ledger_journals_job_id_idx" ON "payments"."ledger_journals"("job_id");

-- CreateIndex
CREATE INDEX "ledger_entries_account_id_created_at_idx" ON "payments"."ledger_entries"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "ledger_entries_journal_id_idx" ON "payments"."ledger_entries"("journal_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_reference_key" ON "payments"."payments"("reference");

-- CreateIndex
CREATE INDEX "payments_job_id_created_at_idx" ON "payments"."payments"("job_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_payer_id_created_at_idx" ON "payments"."payments"("payer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payments_status_method_idx" ON "payments"."payments"("status", "method");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_reference_key" ON "payments"."payouts"("reference");

-- CreateIndex
CREATE INDEX "payouts_recipient_id_created_at_idx" ON "payments"."payouts"("recipient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payouts_status_next_attempt_at_idx" ON "payments"."payouts"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "payouts_payment_id_idx" ON "payments"."payouts"("payment_id");

-- CreateIndex
CREATE INDEX "card_refunds_status_idx" ON "payments"."card_refunds"("status");

-- CreateIndex
CREATE INDEX "card_refunds_payment_id_idx" ON "payments"."card_refunds"("payment_id");

-- AddForeignKey
ALTER TABLE "payments"."ledger_entries" ADD CONSTRAINT "ledger_entries_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "payments"."ledger_journals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "payments"."ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

