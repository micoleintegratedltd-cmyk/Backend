CREATE EXTENSION IF NOT EXISTS postgis;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "platform";

-- CreateTable
CREATE TABLE "platform"."data_keys" (
    "id" INTEGER NOT NULL,
    "wrapped_key" BYTEA NOT NULL,
    "kem_ciphertext" BYTEA NOT NULL,
    "algorithm" TEXT NOT NULL DEFAULT 'x-wing+aes-256-gcm',
    "active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMPTZ(6),

    CONSTRAINT "data_keys_pkey" PRIMARY KEY ("id")
);
