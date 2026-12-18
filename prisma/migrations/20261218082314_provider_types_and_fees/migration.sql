-- CreateEnum
CREATE TYPE "payments"."FeePayee" AS ENUM ('artisan', 'sole_business', 'agency', 'vendor');

-- AlterEnum
ALTER TYPE "identity"."Role" ADD VALUE 'agency_staff';

-- CreateTable
CREATE TABLE "payments"."fee_rates" (
    "payee" "payments"."FeePayee" NOT NULL,
    "basis_points" INTEGER NOT NULL DEFAULT 0,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fee_rates_pkey" PRIMARY KEY ("payee")
);

