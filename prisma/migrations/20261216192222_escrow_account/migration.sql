-- CreateTable
CREATE TABLE "payments"."escrow_account" (
    "id" TEXT NOT NULL,
    "bank_code" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number_cipher" BYTEA NOT NULL,
    "account_name_cipher" BYTEA NOT NULL,
    "last_four" TEXT NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "escrow_account_pkey" PRIMARY KEY ("id")
);

