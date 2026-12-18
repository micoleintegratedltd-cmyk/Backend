-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "verification";

-- CreateEnum
CREATE TYPE "verification"."CaseSubject" AS ENUM ('artisan', 'sole_business', 'agency', 'vendor', 'agency_staff');

-- CreateEnum
CREATE TYPE "verification"."VerificationStatus" AS ENUM ('draft', 'pending', 'needs_documents', 'awaiting_officer', 'assigned', 'visit_planned', 'in_progress', 'paused', 'evidence_submitted', 'rework', 'approved', 'rejected', 'review_required');

-- CreateEnum
CREATE TYPE "verification"."OfficerVisitStatus" AS ENUM ('proposed', 'confirmed', 'change_requested');

-- CreateEnum
CREATE TYPE "verification"."FieldFinding" AS ENUM ('passed', 'failed', 'needs_action');

-- CreateEnum
CREATE TYPE "verification"."CaseDocumentKind" AS ENUM ('owner_id', 'business_proof', 'location_proof', 'service_proof', 'licence', 'other');

-- CreateEnum
CREATE TYPE "verification"."CaseDocumentStatus" AS ENUM ('pending', 'accepted', 'replace');

-- AlterTable
ALTER TABLE "businesses"."businesses" ADD COLUMN     "verified_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "verification"."cases" (
    "id" UUID NOT NULL,
    "subject_type" "verification"."CaseSubject" NOT NULL,
    "subject_id" UUID NOT NULL,
    "status" "verification"."VerificationStatus" NOT NULL DEFAULT 'draft',
    "field_check" BOOLEAN,
    "officer_id" UUID,
    "instructions" TEXT,
    "assigned_at" TIMESTAMPTZ(6),
    "visit_starts_at" TIMESTAMPTZ(6),
    "visit_ends_at" TIMESTAMPTZ(6),
    "visit_message" TEXT,
    "visit_status" "verification"."OfficerVisitStatus",
    "visit_reply" TEXT,
    "visit_started_at" TIMESTAMPTZ(6),
    "checks_cipher" BYTEA,
    "notes_cipher" BYTEA,
    "finding" "verification"."FieldFinding",
    "evidence_submitted_at" TIMESTAMPTZ(6),
    "decision" "verification"."VerificationStatus",
    "decision_reason" TEXT,
    "due_at" TIMESTAMPTZ(6),
    "submitted_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification"."documents" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "kind" "verification"."CaseDocumentKind" NOT NULL,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "file_name" TEXT,
    "status" "verification"."CaseDocumentStatus" NOT NULL DEFAULT 'pending',
    "note" TEXT,
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification"."entries" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "author_id" UUID,
    "kind" TEXT NOT NULL,
    "body" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification"."evidence" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "label" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification"."officers" (
    "user_id" UUID NOT NULL,
    "areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "base_state" TEXT,
    "base_latitude" DOUBLE PRECISION,
    "base_longitude" DOUBLE PRECISION,
    "capacity" INTEGER NOT NULL DEFAULT 5,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "officers_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE INDEX "cases_status_submitted_at_idx" ON "verification"."cases"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "cases_officer_id_status_idx" ON "verification"."cases"("officer_id", "status");

-- CreateIndex
CREATE INDEX "cases_subject_id_created_at_idx" ON "verification"."cases"("subject_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "cases_one_open_per_subject" ON "verification"."cases"("subject_id") WHERE (status NOT IN ('approved', 'rejected'));

-- CreateIndex
CREATE INDEX "documents_case_id_kind_idx" ON "verification"."documents"("case_id", "kind");

-- CreateIndex
CREATE INDEX "entries_case_id_created_at_idx" ON "verification"."entries"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "evidence_case_id_created_at_idx" ON "verification"."evidence"("case_id", "created_at");

-- AddForeignKey
ALTER TABLE "verification"."documents" ADD CONSTRAINT "documents_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "verification"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification"."entries" ADD CONSTRAINT "entries_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "verification"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification"."evidence" ADD CONSTRAINT "evidence_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "verification"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

