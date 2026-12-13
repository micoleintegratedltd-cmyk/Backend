-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "projects";

-- CreateEnum
CREATE TYPE "projects"."ProjectKind" AS ENUM ('posted', 'direct');

-- CreateEnum
CREATE TYPE "projects"."ProjectStatus" AS ENUM ('open', 'hired', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "projects"."TimeSlot" AS ENUM ('morning', 'afternoon', 'evening', 'flexible');

-- CreateEnum
CREATE TYPE "projects"."ProjectBudget" AS ENUM ('open', 'under_20k', 'from_20k_to_50k', 'from_50k_to_100k', 'above_100k');

-- CreateEnum
CREATE TYPE "projects"."AttachmentKind" AS ENUM ('photo', 'video', 'document', 'voice_note');

-- CreateEnum
CREATE TYPE "projects"."RequestStatus" AS ENUM ('pending', 'accepted', 'declined', 'withdrawn');

-- CreateEnum
CREATE TYPE "projects"."DeclineReason" AS ENUM ('too_far', 'fully_booked', 'outside_skills', 'budget_too_low', 'other');

-- CreateTable
CREATE TABLE "projects"."projects" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" "projects"."ProjectKind" NOT NULL,
    "status" "projects"."ProjectStatus" NOT NULL DEFAULT 'open',
    "category_id" UUID NOT NULL,
    "service_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "site_access" TEXT,
    "preferred_date" DATE,
    "time_slot" "projects"."TimeSlot" NOT NULL DEFAULT 'flexible',
    "budget" "projects"."ProjectBudget" NOT NULL DEFAULT 'open',
    "state" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "approx_latitude" DOUBLE PRECISION,
    "approx_longitude" DOUBLE PRECISION,
    "line_cipher" BYTEA NOT NULL,
    "landmark_cipher" BYTEA,
    "coordinates_cipher" BYTEA,
    "match_rounds" INTEGER NOT NULL DEFAULT 0,
    "hired_provider_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects"."project_attachments" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "kind" "projects"."AttachmentKind" NOT NULL,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "duration_seconds" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "project_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects"."requests" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "status" "projects"."RequestStatus" NOT NULL DEFAULT 'pending',
    "distance_km" DOUBLE PRECISION,
    "decline_reason" "projects"."DeclineReason",
    "decline_note" TEXT,
    "viewed_at" TIMESTAMPTZ(6),
    "responded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "projects_customer_id_created_at_idx" ON "projects"."projects"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "project_attachments_project_id_idx" ON "projects"."project_attachments"("project_id");

-- CreateIndex
CREATE INDEX "requests_provider_id_status_created_at_idx" ON "projects"."requests"("provider_id", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "requests_project_id_provider_id_key" ON "projects"."requests"("project_id", "provider_id");

-- AddForeignKey
ALTER TABLE "projects"."project_attachments" ADD CONSTRAINT "project_attachments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects"."requests" ADD CONSTRAINT "requests_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

