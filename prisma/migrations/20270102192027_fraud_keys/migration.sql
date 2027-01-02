-- AlterTable
ALTER TABLE "artisans"."kyc_checks" ADD COLUMN     "nin_key" BYTEA;

-- AlterTable
ALTER TABLE "payments"."bank_accounts" ADD COLUMN     "account_key" BYTEA;

-- AlterTable
ALTER TABLE "verification"."cases" ADD COLUMN     "id_number_key" BYTEA;

-- CreateIndex
CREATE INDEX "kyc_checks_nin_key_idx" ON "artisans"."kyc_checks"("nin_key");

-- CreateIndex
CREATE INDEX "sessions_created_at_idx" ON "identity"."sessions"("created_at");

-- CreateIndex
CREATE INDEX "sessions_device_hash_created_at_idx" ON "identity"."sessions"("device_hash", "created_at");

-- CreateIndex
CREATE INDEX "bank_accounts_account_key_idx" ON "payments"."bank_accounts"("account_key");

-- CreateIndex
CREATE INDEX "cases_id_number_key_idx" ON "verification"."cases"("id_number_key");

