-- CreateTable
CREATE TABLE "agencies"."notes" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "job_id" UUID,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notes_agency_id_created_at_idx" ON "agencies"."notes"("agency_id", "created_at" DESC);

