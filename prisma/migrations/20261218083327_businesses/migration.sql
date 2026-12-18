-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "businesses";

-- CreateEnum
CREATE TYPE "businesses"."BusinessType" AS ENUM ('sole', 'agency');

-- CreateEnum
CREATE TYPE "businesses"."BusinessStatus" AS ENUM ('draft', 'live', 'suspended');

-- CreateEnum
CREATE TYPE "businesses"."BusinessServiceStatus" AS ENUM ('draft', 'live', 'returned', 'rejected');

-- CreateEnum
CREATE TYPE "businesses"."PriceUnit" AS ENUM ('per_job', 'per_visit', 'per_hour', 'per_day', 'per_home', 'per_room', 'per_apartment', 'per_square_metre');

-- CreateTable
CREATE TABLE "businesses"."businesses" (
    "owner_id" UUID NOT NULL,
    "type" "businesses"."BusinessType" NOT NULL,
    "name" TEXT,
    "logo_key" TEXT,
    "description" TEXT,
    "category_id" UUID,
    "founded_year" INTEGER,
    "phone_cipher" BYTEA,
    "email_cipher" BYTEA,
    "address_cipher" BYTEA,
    "base_state" TEXT,
    "base_area" TEXT,
    "base_latitude" DOUBLE PRECISION,
    "base_longitude" DOUBLE PRECISION,
    "service_areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "travel_radius_km" INTEGER,
    "travel_state_wide" BOOLEAN NOT NULL DEFAULT false,
    "working_hours" JSONB,
    "status" "businesses"."BusinessStatus" NOT NULL DEFAULT 'draft',
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "businesses_pkey" PRIMARY KEY ("owner_id")
);

-- CreateTable
CREATE TABLE "businesses"."services" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "included" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "starting_price" INTEGER,
    "price_unit" "businesses"."PriceUnit",
    "duration" TEXT,
    "service_areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "businesses"."BusinessServiceStatus" NOT NULL DEFAULT 'draft',
    "review_note" TEXT,
    "reviewed_at" TIMESTAMPTZ(6),
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "businesses"."service_photos" (
    "id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "businesses"."portfolio_photos" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "caption" TEXT,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portfolio_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discovery"."provider_page_stats" (
    "provider_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "appearances" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "provider_page_stats_pkey" PRIMARY KEY ("provider_id","day")
);

-- CreateIndex
CREATE INDEX "businesses_status_idx" ON "businesses"."businesses"("status");

-- CreateIndex
CREATE INDEX "services_owner_id_status_idx" ON "businesses"."services"("owner_id", "status");

-- CreateIndex
CREATE INDEX "services_status_published_at_idx" ON "businesses"."services"("status", "published_at");

-- CreateIndex
CREATE INDEX "service_photos_service_id_sort_order_idx" ON "businesses"."service_photos"("service_id", "sort_order");

-- CreateIndex
CREATE INDEX "portfolio_photos_owner_id_sort_order_idx" ON "businesses"."portfolio_photos"("owner_id", "sort_order");

-- AddForeignKey
ALTER TABLE "businesses"."services" ADD CONSTRAINT "services_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "businesses"."businesses"("owner_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "businesses"."service_photos" ADD CONSTRAINT "service_photos_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "businesses"."services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "businesses"."portfolio_photos" ADD CONSTRAINT "portfolio_photos_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "businesses"."businesses"("owner_id") ON DELETE CASCADE ON UPDATE CASCADE;

