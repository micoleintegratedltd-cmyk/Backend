-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "artisans";

-- CreateEnum
CREATE TYPE "artisans"."ArtisanStatus" AS ENUM ('draft', 'submitted', 'approved', 'rejected', 'suspended');

-- CreateTable
CREATE TABLE "artisans"."profiles" (
    "user_id" UUID NOT NULL,
    "bio" TEXT,
    "photo_key" TEXT,
    "years_of_experience" INTEGER,
    "category_id" UUID,
    "service_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "custom_services" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "starting_price" INTEGER,
    "working_hours" JSONB,
    "base_state" TEXT,
    "base_area" TEXT,
    "base_latitude" DOUBLE PRECISION,
    "base_longitude" DOUBLE PRECISION,
    "service_areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "travel_radius_km" INTEGER,
    "travel_state_wide" BOOLEAN NOT NULL DEFAULT false,
    "status" "artisans"."ArtisanStatus" NOT NULL DEFAULT 'draft',
    "submitted_at" TIMESTAMPTZ(6),
    "reviewed_at" TIMESTAMPTZ(6),
    "verified_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "artisans"."portfolio_photos" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "caption" TEXT,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portfolio_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "profiles_status_submitted_at_idx" ON "artisans"."profiles"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "portfolio_photos_user_id_sort_order_idx" ON "artisans"."portfolio_photos"("user_id", "sort_order");

-- AddForeignKey
ALTER TABLE "artisans"."portfolio_photos" ADD CONSTRAINT "portfolio_photos_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "artisans"."profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

