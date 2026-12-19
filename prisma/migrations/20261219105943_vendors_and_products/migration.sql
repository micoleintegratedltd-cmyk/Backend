-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "products";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "vendors";

-- CreateEnum
CREATE TYPE "products"."ProductStatus" AS ENUM ('draft', 'in_review', 'active', 'inactive', 'rejected', 'deleted');

-- CreateEnum
CREATE TYPE "vendors"."VendorStatus" AS ENUM ('draft', 'live', 'suspended');

-- CreateTable
CREATE TABLE "products"."products" (
    "id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "specifications" JSONB NOT NULL DEFAULT '[]',
    "sku" TEXT,
    "price_kobo" BIGINT,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "low_stock_at" INTEGER NOT NULL DEFAULT 5,
    "status" "products"."ProductStatus" NOT NULL DEFAULT 'draft',
    "review_note" TEXT,
    "submitted_at" TIMESTAMPTZ(6),
    "reviewed_at" TIMESTAMPTZ(6),
    "published_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products"."product_images" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendors"."vendors" (
    "owner_id" UUID NOT NULL,
    "name" TEXT,
    "description" TEXT,
    "categories" TEXT[],
    "phone_cipher" BYTEA,
    "email_cipher" BYTEA,
    "address_cipher" BYTEA,
    "base_state" TEXT,
    "base_area" TEXT,
    "base_latitude" DOUBLE PRECISION,
    "base_longitude" DOUBLE PRECISION,
    "pickup_hours" JSONB NOT NULL DEFAULT '[]',
    "offers_pickup" BOOLEAN NOT NULL DEFAULT true,
    "delivery_areas" TEXT[],
    "same_day_fee_kobo" BIGINT,
    "standard_fee_kobo" BIGINT,
    "logo_key" TEXT,
    "cover_key" TEXT,
    "status" "vendors"."VendorStatus" NOT NULL DEFAULT 'draft',
    "published_at" TIMESTAMPTZ(6),
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("owner_id")
);

-- CreateIndex
CREATE INDEX "products_vendor_id_status_idx" ON "products"."products"("vendor_id", "status");

-- CreateIndex
CREATE INDEX "products_status_submitted_at_idx" ON "products"."products"("status", "submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "products_sku_per_vendor" ON "products"."products"("vendor_id", "sku") WHERE (status <> 'deleted'::products."ProductStatus");

-- CreateIndex
CREATE INDEX "product_images_product_id_sort_order_idx" ON "products"."product_images"("product_id", "sort_order");

-- CreateIndex
CREATE INDEX "vendors_status_idx" ON "vendors"."vendors"("status");

-- AddForeignKey
ALTER TABLE "products"."product_images" ADD CONSTRAINT "product_images_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"."products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

