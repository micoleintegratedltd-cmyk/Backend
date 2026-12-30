-- AlterTable
ALTER TABLE "identity"."users" ADD COLUMN     "restricted_at" TIMESTAMPTZ(6),
ADD COLUMN     "restriction_reason" TEXT,
ADD COLUMN     "suspended_until" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "identity"."admin_notes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body_cipher" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_notes_user_id_created_at_idx" ON "identity"."admin_notes"("user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "identity"."admin_notes" ADD CONSTRAINT "admin_notes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

