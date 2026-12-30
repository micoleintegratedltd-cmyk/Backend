-- CreateEnum
CREATE TYPE "identity"."AdminRole" AS ENUM ('super_admin', 'operations', 'disputes', 'finance', 'support');

-- AlterTable
ALTER TABLE "identity"."users" ADD COLUMN     "admin_roles" "identity"."AdminRole"[] DEFAULT ARRAY[]::"identity"."AdminRole"[];

