-- CreateEnum
CREATE TYPE "artisans"."DocumentKind" AS ENUM ('id_front', 'id_back', 'certificate');

-- CreateEnum
CREATE TYPE "artisans"."ReviewDecision" AS ENUM ('approved', 'rejected');

-- CreateTable
CREATE TABLE "artisans"."documents" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "artisans"."DocumentKind" NOT NULL,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "file_name" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "artisans"."application_reviews" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "decision" "artisans"."ReviewDecision" NOT NULL,
    "reason" TEXT,
    "record" JSONB NOT NULL,
    "signature" BYTEA NOT NULL,
    "signature_key_id" TEXT NOT NULL,
    "signature_algorithm" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "application_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "documents_user_id_kind_idx" ON "artisans"."documents"("user_id", "kind");

-- CreateIndex
CREATE INDEX "application_reviews_user_id_created_at_idx" ON "artisans"."application_reviews"("user_id", "created_at" DESC);

