-- AlterEnum
BEGIN;
CREATE TYPE "payments"."PaymentStatus_new" AS ENUM ('pending', 'succeeded', 'failed', 'cancelled');
ALTER TABLE "payments"."payments" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "payments"."payments" ALTER COLUMN "status" TYPE "payments"."PaymentStatus_new" USING ("status"::text::"payments"."PaymentStatus_new");
ALTER TYPE "payments"."PaymentStatus" RENAME TO "PaymentStatus_old";
ALTER TYPE "payments"."PaymentStatus_new" RENAME TO "PaymentStatus";
DROP TYPE "payments"."PaymentStatus_old";
ALTER TABLE "payments"."payments" ALTER COLUMN "status" SET DEFAULT 'pending';
COMMIT;

-- DropIndex
DROP INDEX "payments"."payments_status_method_idx";

-- AlterTable
ALTER TABLE "payments"."payments" DROP COLUMN "method",
DROP COLUMN "receipt_key",
DROP COLUMN "rejection_reason",
DROP COLUMN "reviewed_by",
DROP COLUMN "submitted_at";

-- DropTable
DROP TABLE "payments"."escrow_account";

-- DropEnum
DROP TYPE "payments"."PaymentMethod";

