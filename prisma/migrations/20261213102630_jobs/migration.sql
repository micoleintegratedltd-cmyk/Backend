-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "jobs";

-- CreateEnum
CREATE TYPE "jobs"."JobStatus" AS ENUM ('quoting', 'quoted', 'awaiting_payment', 'scheduling', 'visit_booked', 'visited', 'revised_quoted', 'awaiting_top_up', 'ready', 'in_progress', 'awaiting_confirmation', 'disputed', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "jobs"."Party" AS ENUM ('customer', 'provider', 'admin', 'system');

-- CreateEnum
CREATE TYPE "jobs"."QuoteKind" AS ENUM ('initial', 'revised');

-- CreateEnum
CREATE TYPE "jobs"."QuoteStatus" AS ENUM ('sent', 'changes_requested', 'accepted', 'rejected', 'superseded');

-- CreateEnum
CREATE TYPE "jobs"."VisitStatus" AS ENUM ('pending', 'accepted', 'declined', 'superseded');

-- CreateEnum
CREATE TYPE "jobs"."JobFilePurpose" AS ENUM ('visit_photo', 'progress_photo', 'task_photo', 'completion_photo', 'change_photo');

-- CreateEnum
CREATE TYPE "jobs"."ChangeStatus" AS ENUM ('awaiting_price', 'awaiting_review', 'awaiting_customer', 'awaiting_top_up', 'applied', 'declined', 'rejected', 'withdrawn');

-- CreateTable
CREATE TABLE "jobs"."jobs" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "service_id" UUID,
    "status" "jobs"."JobStatus" NOT NULL DEFAULT 'quoting',
    "agreed_total_kobo" BIGINT,
    "pending_total_kobo" BIGINT,
    "transport_kobo" BIGINT,
    "accepted_quote_id" UUID,
    "visit_starts_at" TIMESTAMPTZ(6),
    "visit_ends_at" TIMESTAMPTZ(6),
    "visit_checked_in_at" TIMESTAMPTZ(6),
    "visit_findings" TEXT,
    "visit_extra_materials" TEXT,
    "started_at" TIMESTAMPTZ(6),
    "completion_requested_at" TIMESTAMPTZ(6),
    "completion_note" TEXT,
    "confirm_by" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" "jobs"."Party",
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs"."quotes" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" "jobs"."QuoteKind" NOT NULL,
    "status" "jobs"."QuoteStatus" NOT NULL DEFAULT 'sent',
    "charges" JSONB NOT NULL,
    "materials" JSONB NOT NULL,
    "total_kobo" BIGINT NOT NULL,
    "transport_kobo" BIGINT NOT NULL,
    "duration_days" INTEGER,
    "warranty_months" INTEGER,
    "approach" TEXT,
    "note" TEXT,
    "valid_until" DATE NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL,
    "viewed_at" TIMESTAMPTZ(6),
    "responded_at" TIMESTAMPTZ(6),
    "response_note" TEXT,
    "reject_reason" TEXT,
    "flagged_lines" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs"."visit_proposals" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "proposed_by" "jobs"."Party" NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "note" TEXT,
    "status" "jobs"."VisitStatus" NOT NULL DEFAULT 'pending',
    "responded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "visit_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs"."tasks" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "estimate_minutes" INTEGER,
    "done_at" TIMESTAMPTZ(6),
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs"."updates" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "note" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs"."files" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "purpose" "jobs"."JobFilePurpose" NOT NULL,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "task_id" UUID,
    "update_id" UUID,
    "change_request_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs"."change_requests" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "initiated_by" "jobs"."Party" NOT NULL,
    "description" TEXT NOT NULL,
    "status" "jobs"."ChangeStatus" NOT NULL,
    "previous_total_kobo" BIGINT NOT NULL,
    "new_total_kobo" BIGINT,
    "charges" JSONB,
    "materials" JSONB,
    "note" TEXT,
    "needs_review" BOOLEAN NOT NULL DEFAULT false,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,
    "decline_reason" TEXT,
    "decline_note" TEXT,
    "held_kobo" BIGINT,
    "held_outcome" TEXT,
    "settled_by" UUID,
    "settled_at" TIMESTAMPTZ(6),
    "responded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs"."activities" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "actor" "jobs"."Party" NOT NULL,
    "actor_id" UUID,
    "type" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "jobs_request_id_key" ON "jobs"."jobs"("request_id");

-- CreateIndex
CREATE INDEX "jobs_customer_id_updated_at_idx" ON "jobs"."jobs"("customer_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "jobs_provider_id_updated_at_idx" ON "jobs"."jobs"("provider_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "jobs_project_id_idx" ON "jobs"."jobs"("project_id");

-- CreateIndex
CREATE INDEX "jobs_status_confirm_by_idx" ON "jobs"."jobs"("status", "confirm_by");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_job_id_version_key" ON "jobs"."quotes"("job_id", "version");

-- CreateIndex
CREATE INDEX "visit_proposals_job_id_created_at_idx" ON "jobs"."visit_proposals"("job_id", "created_at");

-- CreateIndex
CREATE INDEX "tasks_job_id_position_idx" ON "jobs"."tasks"("job_id", "position");

-- CreateIndex
CREATE INDEX "updates_job_id_created_at_idx" ON "jobs"."updates"("job_id", "created_at");

-- CreateIndex
CREATE INDEX "files_job_id_created_at_idx" ON "jobs"."files"("job_id", "created_at");

-- CreateIndex
CREATE INDEX "change_requests_job_id_created_at_idx" ON "jobs"."change_requests"("job_id", "created_at");

-- CreateIndex
CREATE INDEX "change_requests_status_created_at_idx" ON "jobs"."change_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "activities_job_id_created_at_idx" ON "jobs"."activities"("job_id", "created_at");

