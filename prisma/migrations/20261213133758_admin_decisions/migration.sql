-- CreateTable
CREATE TABLE "platform"."admin_decisions" (
    "id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "record" JSONB NOT NULL,
    "signature" BYTEA NOT NULL,
    "signature_key_id" TEXT NOT NULL,
    "signature_algorithm" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "admin_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_decisions_subject_id_created_at_idx" ON "platform"."admin_decisions"("subject_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "admin_decisions_admin_id_created_at_idx" ON "platform"."admin_decisions"("admin_id", "created_at" DESC);

