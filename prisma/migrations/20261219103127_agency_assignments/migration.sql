-- CreateEnum
CREATE TYPE "agencies"."AssignmentStatus" AS ENUM ('notified', 'acknowledged', 'declined', 'expired', 'released');

-- CreateEnum
CREATE TYPE "agencies"."SubmissionStatus" AS ENUM ('pending', 'approved', 'returned');

-- AlterTable
ALTER TABLE "jobs"."jobs" ADD COLUMN     "team" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "agencies"."assignments" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "lead" BOOLEAN NOT NULL DEFAULT false,
    "status" "agencies"."AssignmentStatus" NOT NULL DEFAULT 'notified',
    "decline_reason" TEXT,
    "assigned_by" UUID NOT NULL,
    "respond_by" TIMESTAMPTZ(6) NOT NULL,
    "responded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agencies"."work_submissions" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "note" TEXT,
    "photo_keys" TEXT[],
    "status" "agencies"."SubmissionStatus" NOT NULL DEFAULT 'pending',
    "review_note" TEXT,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "work_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agencies"."staff_reports" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "staff_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assignments_job_id_created_at_idx" ON "agencies"."assignments"("job_id", "created_at");

-- CreateIndex
CREATE INDEX "assignments_staff_id_status_idx" ON "agencies"."assignments"("staff_id", "status");

-- CreateIndex
CREATE INDEX "assignments_status_respond_by_idx" ON "agencies"."assignments"("status", "respond_by");

-- CreateIndex
CREATE UNIQUE INDEX "assignments_one_live_per_staff" ON "agencies"."assignments"("job_id", "staff_id") WHERE (status = ANY (ARRAY['notified'::agencies."AssignmentStatus", 'acknowledged'::agencies."AssignmentStatus"]));

-- CreateIndex
CREATE INDEX "work_submissions_job_id_created_at_idx" ON "agencies"."work_submissions"("job_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "submissions_one_pending_per_job" ON "agencies"."work_submissions"("job_id") WHERE (status = 'pending'::agencies."SubmissionStatus");

-- CreateIndex
CREATE INDEX "staff_reports_job_id_created_at_idx" ON "agencies"."staff_reports"("job_id", "created_at");

