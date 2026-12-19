-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "orders";

-- CreateEnum
CREATE TYPE "orders"."OrderStatus" AS ENUM ('awaiting_payment', 'paid', 'accepted', 'ready_for_pickup', 'dispatched', 'delivered', 'completed', 'rejected', 'expired', 'cancelled', 'unpaid');

-- CreateEnum
CREATE TYPE "orders"."Fulfilment" AS ENUM ('pickup', 'standard', 'same_day');

-- AlterEnum
ALTER TYPE "payments"."PaymentPurpose" ADD VALUE 'order';

-- AlterTable
ALTER TABLE "payments"."payments" ADD COLUMN     "order_id" UUID;

-- CreateTable
CREATE TABLE "orders"."cart_items" (
    "customer_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("customer_id","product_id")
);

-- CreateTable
CREATE TABLE "orders"."orders" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "status" "orders"."OrderStatus" NOT NULL,
    "fulfilment" "orders"."Fulfilment" NOT NULL,
    "items_kobo" BIGINT NOT NULL,
    "delivery_kobo" BIGINT NOT NULL,
    "total_kobo" BIGINT NOT NULL,
    "delivery_area" TEXT,
    "address_cipher" BYTEA,
    "note" TEXT,
    "payment_id" UUID,
    "hold_until" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "accept_by" TIMESTAMPTZ(6),
    "accepted_at" TIMESTAMPTZ(6),
    "reject_reason" TEXT,
    "ready_at" TIMESTAMPTZ(6),
    "dispatched_at" TIMESTAMPTZ(6),
    "rider_name" TEXT,
    "rider_phone_cipher" BYTEA,
    "delivered_at" TIMESTAMPTZ(6),
    "confirm_by" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders"."order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "image_key" TEXT,
    "unit_kobo" BIGINT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders"."events" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "actor" TEXT NOT NULL,
    "actor_id" UUID,
    "type" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "orders_customer_id_created_at_idx" ON "orders"."orders"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_vendor_id_status_created_at_idx" ON "orders"."orders"("vendor_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_status_accept_by_idx" ON "orders"."orders"("status", "accept_by");

-- CreateIndex
CREATE INDEX "orders_status_confirm_by_idx" ON "orders"."orders"("status", "confirm_by");

-- CreateIndex
CREATE INDEX "orders_status_hold_until_idx" ON "orders"."orders"("status", "hold_until");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "orders"."order_items"("order_id");

-- CreateIndex
CREATE INDEX "events_order_id_created_at_idx" ON "orders"."events"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_order_id_idx" ON "payments"."payments"("order_id");

-- AddForeignKey
ALTER TABLE "orders"."order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A payment is for exactly one of a job, an order or an invoice.
ALTER TABLE "payments"."payments" DROP CONSTRAINT "payments_job_or_invoice";
ALTER TABLE "payments"."payments" ADD CONSTRAINT "payments_one_subject"
  CHECK (num_nonnulls("job_id", "invoice_id", "order_id") = 1);
