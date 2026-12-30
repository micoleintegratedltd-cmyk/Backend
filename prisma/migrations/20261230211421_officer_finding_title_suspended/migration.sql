-- AlterEnum
ALTER TYPE "verification"."VerificationStatus" ADD VALUE 'suspended';

-- AlterTable
ALTER TABLE "verification"."cases" ADD COLUMN     "finding_title" TEXT;

