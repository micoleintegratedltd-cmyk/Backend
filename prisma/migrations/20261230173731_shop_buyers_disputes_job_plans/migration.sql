-- CreateEnum
CREATE TYPE "disputes"."CaseParty" AS ENUM ('customer', 'provider');

-- CreateEnum
CREATE TYPE "jobs"."MaterialsPlan" AS ENUM ('shop', 'myself');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "disputes"."CaseStatus" ADD VALUE 'awaiting_customer';
ALTER TYPE "disputes"."CaseStatus" ADD VALUE 'withdrawn';

-- AlterTable
ALTER TABLE "disputes"."cases" ADD COLUMN     "opened_by" "disputes"."CaseParty" NOT NULL DEFAULT 'customer';

-- AlterTable
ALTER TABLE "jobs"."jobs" ADD COLUMN     "materials_plan" "jobs"."MaterialsPlan",
ADD COLUMN     "planned_start_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "orders"."orders" ADD COLUMN     "receipt_number" TEXT,
ADD COLUMN     "receiver_name" TEXT,
ADD COLUMN     "receiver_phone_cipher" BYTEA,
ADD COLUMN     "vat_kobo" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "vendors"."vendors" ADD COLUMN     "vat_registered" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "orders"."receipt_counter" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "last" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "receipt_counter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "orders_receipt_number_key" ON "orders"."orders"("receipt_number");

