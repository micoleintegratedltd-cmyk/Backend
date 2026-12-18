-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "agencies";

-- CreateEnum
CREATE TYPE "agencies"."StaffStatus" AS ENUM ('invited', 'pending', 'active', 'inactive', 'removed');

-- CreateEnum
CREATE TYPE "agencies"."PermissionRequestStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateTable
CREATE TABLE "agencies"."roles" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agencies"."staff" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "user_id" UUID,
    "full_name" TEXT NOT NULL,
    "email_cipher" BYTEA NOT NULL,
    "email_hash" TEXT NOT NULL,
    "role_id" UUID NOT NULL,
    "skills" UUID[],
    "working_days" TEXT[],
    "status" "agencies"."StaffStatus" NOT NULL DEFAULT 'invited',
    "invite_token_hash" TEXT,
    "invite_expires_at" TIMESTAMPTZ(6),
    "id_document_key" TEXT,
    "accepted_at" TIMESTAMPTZ(6),
    "activated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agencies"."changes" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "staff_id" UUID,
    "role_id" UUID,
    "kind" TEXT NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agencies"."permission_requests" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "note" TEXT,
    "status" "agencies"."PermissionRequestStatus" NOT NULL DEFAULT 'pending',
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "permission_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "roles_agency_id_idx" ON "agencies"."roles"("agency_id");

-- CreateIndex
CREATE UNIQUE INDEX "roles_agency_id_name_key" ON "agencies"."roles"("agency_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "staff_user_id_key" ON "agencies"."staff"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_invite_token_hash_key" ON "agencies"."staff"("invite_token_hash");

-- CreateIndex
CREATE INDEX "staff_agency_id_status_idx" ON "agencies"."staff"("agency_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "staff_agency_id_email_hash_key" ON "agencies"."staff"("agency_id", "email_hash");

-- CreateIndex
CREATE INDEX "changes_agency_id_created_at_idx" ON "agencies"."changes"("agency_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "changes_staff_id_created_at_idx" ON "agencies"."changes"("staff_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "permission_requests_agency_id_status_idx" ON "agencies"."permission_requests"("agency_id", "status");

