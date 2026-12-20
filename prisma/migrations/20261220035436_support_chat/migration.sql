-- AlterTable
ALTER TABLE "messaging"."conversations" ADD COLUMN     "resolved_at" TIMESTAMPTZ(6);

-- CreateIndex
CREATE INDEX "conversations_kind_last_message_at_idx" ON "messaging"."conversations"("kind", "last_message_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "conversations_one_support_chat" ON "messaging"."conversations"("customer_id") WHERE (kind = 'support'::text);

