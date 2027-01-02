-- CreateEnum
CREATE TYPE "messaging"."TicketPriority" AS ENUM ('low', 'normal', 'high', 'urgent');

-- CreateEnum
CREATE TYPE "messaging"."TicketStatus" AS ENUM ('open', 'waiting', 'closed');

-- CreateEnum
CREATE TYPE "notifications"."DeliveryStatus" AS ENUM ('failed', 'sent', 'dismissed');

-- CreateTable
CREATE TABLE "messaging"."support_tickets" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "job_id" UUID,
    "order_id" UUID,
    "priority" "messaging"."TicketPriority" NOT NULL DEFAULT 'normal',
    "status" "messaging"."TicketStatus" NOT NULL DEFAULT 'open',
    "owner_id" UUID,
    "awaiting_since" TIMESTAMPTZ(6),
    "reply_by" TIMESTAMPTZ(6),
    "escalated_at" TIMESTAMPTZ(6),
    "escalation_cipher" BYTEA,
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications"."delivery_failures" (
    "id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" "notifications"."DeliveryStatus" NOT NULL DEFAULT 'failed',
    "error" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_failures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_number_key" ON "messaging"."support_tickets"("number");

-- CreateIndex
CREATE INDEX "support_tickets_status_reply_by_idx" ON "messaging"."support_tickets"("status", "reply_by");

-- CreateIndex
CREATE INDEX "support_tickets_owner_id_status_idx" ON "messaging"."support_tickets"("owner_id", "status");

-- CreateIndex
CREATE INDEX "support_tickets_user_id_created_at_idx" ON "messaging"."support_tickets"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_one_open_per_person" ON "messaging"."support_tickets"("user_id") WHERE (status <> 'closed'::messaging."TicketStatus");

-- CreateIndex
CREATE INDEX "delivery_failures_status_type_channel_idx" ON "notifications"."delivery_failures"("status", "type", "channel");


-- Support chats still open get a ticket: open if the person wrote last, waiting if the team did.
INSERT INTO "messaging"."support_tickets"
  ("id", "conversation_id", "user_id", "subject", "status", "awaiting_since", "reply_by", "created_at", "updated_at")
SELECT
  gen_random_uuid(), c.id, c.customer_id, 'Support request',
  CASE WHEN m.sender_id = c.customer_id THEN 'open' ELSE 'waiting' END::"messaging"."TicketStatus",
  CASE WHEN m.sender_id = c.customer_id THEN m.created_at END,
  CASE WHEN m.sender_id = c.customer_id THEN m.created_at + interval '24 hours' END,
  c.created_at, now()
FROM "messaging"."conversations" c
JOIN LATERAL (
  SELECT sender_id, created_at FROM "messaging"."messages"
  WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1
) m ON true
WHERE c.kind = 'support' AND c.resolved_at IS NULL;
