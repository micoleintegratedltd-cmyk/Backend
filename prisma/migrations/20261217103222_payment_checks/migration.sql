-- AlterEnum
ALTER TYPE "payments"."PaymentStatus" ADD VALUE 'underpaid';

-- AlterTable
ALTER TABLE "payments"."payments" ADD COLUMN     "checked_at" TIMESTAMPTZ(6),
ADD COLUMN     "received_kobo" BIGINT;

-- CreateIndex
CREATE INDEX "payments_status_created_at_idx" ON "payments"."payments"("status", "created_at");

-- Payments already paid got exactly what was asked for.
UPDATE "payments"."payments" SET "received_kobo" = "amount_kobo" WHERE "status" = 'succeeded';
