-- AlterTable
ALTER TABLE "jobs"."change_requests" ADD COLUMN     "held_provider_kobo" BIGINT;

-- AlterTable
ALTER TABLE "jobs"."jobs" ADD COLUMN     "pause_reason" TEXT,
ADD COLUMN     "paused_at" TIMESTAMPTZ(6),
ADD COLUMN     "paused_by" UUID;

