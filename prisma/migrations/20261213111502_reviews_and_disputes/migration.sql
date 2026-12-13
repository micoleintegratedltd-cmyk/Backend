-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "disputes";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "reviews";

-- CreateEnum
CREATE TYPE "disputes"."CaseKind" AS ENUM ('dispute', 'extra_money');

-- CreateEnum
CREATE TYPE "disputes"."CaseStatus" AS ENUM ('awaiting_provider', 'under_review', 'resolved');

-- CreateEnum
CREATE TYPE "disputes"."CaseOutcome" AS ENUM ('release', 'refund_minus_fare', 'split', 'upheld', 'not_upheld');

-- CreateEnum
CREATE TYPE "reviews"."ReviewDirection" AS ENUM ('customer_to_provider', 'provider_to_customer');

-- CreateTable
CREATE TABLE "discovery"."provider_stats" (
    "provider_id" UUID NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "review_count" INTEGER NOT NULL DEFAULT 0,
    "completed_jobs" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "provider_stats_pkey" PRIMARY KEY ("provider_id")
);

-- CreateTable
CREATE TABLE "disputes"."cases" (
    "id" UUID NOT NULL,
    "kind" "disputes"."CaseKind" NOT NULL,
    "job_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "status" "disputes"."CaseStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount_kobo" BIGINT,
    "asked_by" TEXT,
    "asked_via" TEXT,
    "respond_by" TIMESTAMPTZ(6),
    "provider_response" TEXT,
    "responded_at" TIMESTAMPTZ(6),
    "outcome" "disputes"."CaseOutcome",
    "provider_kobo" BIGINT,
    "customer_kobo" BIGINT,
    "decision_note" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "record" JSONB,
    "signature" BYTEA,
    "signature_key_id" TEXT,
    "signature_algorithm" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disputes"."events" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "actor" TEXT NOT NULL,
    "actor_id" UUID,
    "type" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disputes"."files" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews"."reviews" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "direction" "reviews"."ReviewDirection" NOT NULL,
    "overall" INTEGER NOT NULL,
    "quality" INTEGER,
    "punctuality" INTEGER,
    "communication" INTEGER,
    "value" INTEGER,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "text" TEXT,
    "photo_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "voice_note_key" TEXT,
    "voice_note_seconds" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cases_status_created_at_idx" ON "disputes"."cases"("status", "created_at");

-- CreateIndex
CREATE INDEX "cases_status_respond_by_idx" ON "disputes"."cases"("status", "respond_by");

-- CreateIndex
CREATE INDEX "cases_job_id_idx" ON "disputes"."cases"("job_id");

-- CreateIndex
CREATE INDEX "cases_customer_id_created_at_idx" ON "disputes"."cases"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "cases_provider_id_created_at_idx" ON "disputes"."cases"("provider_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "events_case_id_created_at_idx" ON "disputes"."events"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "files_case_id_created_at_idx" ON "disputes"."files"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "reviews_subject_id_direction_created_at_idx" ON "reviews"."reviews"("subject_id", "direction", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "reviews_job_id_author_id_key" ON "reviews"."reviews"("job_id", "author_id");

