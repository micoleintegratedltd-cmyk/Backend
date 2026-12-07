-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "customers";

-- CreateEnum
CREATE TYPE "customers"."Language" AS ENUM ('english', 'pidgin', 'yoruba', 'igbo', 'hausa', 'french');

-- CreateEnum
CREATE TYPE "customers"."Gender" AS ENUM ('female', 'male', 'other', 'prefer_not_to_say');

-- CreateEnum
CREATE TYPE "customers"."ProviderType" AS ENUM ('individual_artisan', 'sole_business', 'agency');

-- CreateEnum
CREATE TYPE "customers"."BudgetBand" AS ENUM ('under_20k', 'from_20k_to_50k', 'from_50k_to_150k', 'from_150k_to_500k', 'above_500k');

-- CreateTable
CREATE TABLE "customers"."profiles" (
    "user_id" UUID NOT NULL,
    "date_of_birth_cipher" BYTEA,
    "gender_cipher" BYTEA,
    "preferred_language" "customers"."Language",
    "other_languages" "customers"."Language"[] DEFAULT ARRAY[]::"customers"."Language"[],
    "photo_key" TEXT,
    "preferred_category_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "provider_types" "customers"."ProviderType"[] DEFAULT ARRAY[]::"customers"."ProviderType"[],
    "budget_band" "customers"."BudgetBand",
    "profile_saved_at" TIMESTAMPTZ(6),
    "preferences_saved_at" TIMESTAMPTZ(6),
    "onboarding_completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "customers"."addresses" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "line_cipher" BYTEA NOT NULL,
    "landmark_cipher" BYTEA,
    "coordinates_cipher" BYTEA,
    "approx_latitude" DOUBLE PRECISION,
    "approx_longitude" DOUBLE PRECISION,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers"."notification_settings" (
    "user_id" UUID NOT NULL,
    "in_app" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT true,
    "sms" BOOLEAN NOT NULL DEFAULT true,
    "whatsapp" BOOLEAN NOT NULL DEFAULT false,
    "quiet_hours_enabled" BOOLEAN NOT NULL DEFAULT false,
    "quiet_from" TEXT,
    "quiet_to" TEXT,
    "configured_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE INDEX "addresses_user_id_idx" ON "customers"."addresses"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "addresses_one_default_per_user" ON "customers"."addresses"("user_id") WHERE (is_default);

-- AddForeignKey
ALTER TABLE "customers"."addresses" ADD CONSTRAINT "addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "customers"."profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers"."notification_settings" ADD CONSTRAINT "notification_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "customers"."profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

