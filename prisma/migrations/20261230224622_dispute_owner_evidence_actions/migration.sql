-- AlterEnum
ALTER TYPE "disputes"."CaseStatus" ADD VALUE 'provider_contacted';

-- AlterTable
ALTER TABLE "disputes"."cases" ADD COLUMN     "decision_action" TEXT,
ADD COLUMN     "owner_id" UUID,
ADD COLUMN     "staff_member_id" UUID;

-- CreateTable
CREATE TABLE "disputes"."evidence_requests" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "party" "disputes"."CaseParty" NOT NULL,
    "note" TEXT NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "requested_by" UUID NOT NULL,
    "answered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "evidence_requests_case_id_created_at_idx" ON "disputes"."evidence_requests"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "cases_owner_id_idx" ON "disputes"."cases"("owner_id");

