-- AlterEnum
ALTER TYPE "agencies"."StaffStatus" ADD VALUE 'declined';

-- AlterTable
ALTER TABLE "agencies"."changes" ALTER COLUMN "actor_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "agencies"."staff" ADD COLUMN     "status_note" TEXT,
ADD COLUMN     "status_reason" TEXT;

