-- AlterTable
ALTER TABLE "jobs"."jobs" ADD COLUMN     "escalated_at" TIMESTAMPTZ(6),
ADD COLUMN     "escalated_by" UUID,
ADD COLUMN     "escalation_reason" TEXT;

-- CreateTable
CREATE TABLE "jobs"."job_admin_notes" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body_cipher" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_admin_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_admin_notes_job_id_created_at_idx" ON "jobs"."job_admin_notes"("job_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "jobs"."job_admin_notes" ADD CONSTRAINT "job_admin_notes_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"."jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

