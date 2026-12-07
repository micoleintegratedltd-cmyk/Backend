-- CreateEnum
CREATE TYPE "artisans"."IdDocumentType" AS ENUM ('nin_slip', 'voters_card', 'drivers_licence', 'international_passport');

-- CreateEnum
CREATE TYPE "artisans"."KycStatus" AS ENUM ('pending', 'clear', 'attention', 'block', 'error');

-- CreateTable
CREATE TABLE "artisans"."verifications" (
    "user_id" UUID NOT NULL,
    "first_name_cipher" BYTEA,
    "last_name_cipher" BYTEA,
    "date_of_birth_cipher" BYTEA,
    "gender_cipher" BYTEA,
    "alternate_phone_cipher" BYTEA,
    "workshop_state" TEXT,
    "workshop_area" TEXT,
    "workshop_line_cipher" BYTEA,
    "workshop_landmark_cipher" BYTEA,
    "workshop_coordinates_cipher" BYTEA,
    "id_type" "artisans"."IdDocumentType",
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "verifications_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "artisans"."kyc_checks" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "smile_job_id" TEXT,
    "status" "artisans"."KycStatus" NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "message" TEXT,
    "nin_mask_cipher" BYTEA NOT NULL,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "kyc_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kyc_checks_smile_job_id_key" ON "artisans"."kyc_checks"("smile_job_id");

-- CreateIndex
CREATE INDEX "kyc_checks_user_id_submitted_at_idx" ON "artisans"."kyc_checks"("user_id", "submitted_at" DESC);

