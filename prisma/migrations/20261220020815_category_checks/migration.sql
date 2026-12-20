-- AlterTable
ALTER TABLE "catalog"."categories" ADD COLUMN     "field_check_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "licence_required" BOOLEAN NOT NULL DEFAULT false;

