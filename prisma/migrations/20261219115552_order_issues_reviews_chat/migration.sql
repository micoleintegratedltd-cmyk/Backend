-- CreateEnum
CREATE TYPE "orders"."IssueStatus" AS ENUM ('open', 'replacing', 'partly_refunded', 'escalated', 'resolved');

-- AlterEnum
ALTER TYPE "orders"."OrderStatus" ADD VALUE 'issue';

-- AlterTable
ALTER TABLE "messaging"."conversations" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'project',
ALTER COLUMN "project_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "orders"."orders" ADD COLUMN     "cancel_request_note" TEXT,
ADD COLUMN     "cancel_requested_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "products"."products" ADD COLUMN     "rating_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rating_sum" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "vendors"."vendors" ADD COLUMN     "rating_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rating_sum" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "orders"."issues" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "status" "orders"."IssueStatus" NOT NULL DEFAULT 'open',
    "vendor_note" TEXT,
    "refunded_kobo" BIGINT NOT NULL DEFAULT 0,
    "decision_note" TEXT,
    "decided_by" UUID,
    "responded_at" TIMESTAMPTZ(6),
    "escalated_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders"."product_reviews" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders"."vendor_reviews" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendor_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "issues_order_id_key" ON "orders"."issues"("order_id");

-- CreateIndex
CREATE INDEX "issues_status_created_at_idx" ON "orders"."issues"("status", "created_at");

-- CreateIndex
CREATE INDEX "product_reviews_product_id_created_at_idx" ON "orders"."product_reviews"("product_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "product_reviews_order_id_product_id_key" ON "orders"."product_reviews"("order_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_reviews_order_id_key" ON "orders"."vendor_reviews"("order_id");

-- CreateIndex
CREATE INDEX "vendor_reviews_vendor_id_created_at_idx" ON "orders"."vendor_reviews"("vendor_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "conversations_one_shop_chat" ON "messaging"."conversations"("customer_id", "provider_id") WHERE (kind = 'shop'::text);

