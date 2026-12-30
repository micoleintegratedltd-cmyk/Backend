-- AlterEnum
ALTER TYPE "jobs"."JobFilePurpose" ADD VALUE 'change_follow_up';

-- AlterTable
ALTER TABLE "catalog"."categories" ADD COLUMN     "image_key" TEXT;

-- AlterTable
ALTER TABLE "identity"."legal_documents" ADD COLUMN     "body" TEXT;

-- AlterTable
ALTER TABLE "jobs"."change_requests" ADD COLUMN     "follow_up_at" TIMESTAMPTZ(6),
ADD COLUMN     "follow_up_note" TEXT;

-- AlterTable
ALTER TABLE "verification"."cases" ADD COLUMN     "details_cipher" BYTEA;

-- CreateTable
CREATE TABLE "discovery"."featured_providers" (
    "provider_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "added_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "featured_providers_pkey" PRIMARY KEY ("provider_id")
);

-- CreateTable
CREATE TABLE "reviews"."platform_ratings" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "party" TEXT NOT NULL,
    "stars" INTEGER NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_ratings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_ratings_created_at_idx" ON "reviews"."platform_ratings"("created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "platform_ratings_job_id_author_id_key" ON "reviews"."platform_ratings"("job_id", "author_id");

