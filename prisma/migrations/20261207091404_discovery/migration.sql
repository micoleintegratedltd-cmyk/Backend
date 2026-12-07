-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "discovery";

-- CreateEnum
CREATE TYPE "discovery"."provider_type" AS ENUM ('individual_artisan', 'sole_business', 'agency');

-- CreateTable
CREATE TABLE "discovery"."provider_listings" (
    "provider_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "photo_key" TEXT,
    "provider_type" "discovery"."provider_type" NOT NULL DEFAULT 'individual_artisan',
    "category_id" UUID,
    "category_slug" TEXT,
    "category_name" TEXT,
    "service_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "service_names" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bio" TEXT,
    "years_of_experience" INTEGER,
    "starting_price" INTEGER,
    "working_hours" JSONB NOT NULL DEFAULT '[]',
    "working_days" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "base_state" TEXT,
    "base_area" TEXT,
    "service_areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "location" geography(Point, 4326),
    "travel_radius_km" INTEGER,
    "travel_state_wide" BOOLEAN NOT NULL DEFAULT false,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMPTZ(6),
    "id_verified" BOOLEAN NOT NULL DEFAULT false,
    "rating" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "review_count" INTEGER NOT NULL DEFAULT 0,
    "completed_jobs" INTEGER NOT NULL DEFAULT 0,
    "search_document" TEXT NOT NULL,
    "member_since" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_listings_pkey" PRIMARY KEY ("provider_id")
);

-- CreateTable
CREATE TABLE "discovery"."saved_providers" (
    "customer_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_providers_pkey" PRIMARY KEY ("customer_id","provider_id")
);

-- CreateTable
CREATE TABLE "discovery"."recent_searches" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "query" TEXT,
    "category_id" UUID,
    "area" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recent_searches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "provider_listings_category_id_idx" ON "discovery"."provider_listings"("category_id");

-- CreateIndex
CREATE INDEX "provider_listings_location_idx" ON "discovery"."provider_listings" USING GIST ("location");

-- CreateIndex
CREATE INDEX "provider_listings_search_document_idx" ON "discovery"."provider_listings" USING GIN ("search_document" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "saved_providers_customer_id_created_at_idx" ON "discovery"."saved_providers"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "recent_searches_customer_id_created_at_idx" ON "discovery"."recent_searches"("customer_id", "created_at" DESC);

