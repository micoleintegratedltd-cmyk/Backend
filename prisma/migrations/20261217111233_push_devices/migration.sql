-- CreateEnum
CREATE TYPE "notifications"."PushPlatform" AS ENUM ('android', 'ios', 'web');

-- CreateTable
CREATE TABLE "notifications"."push_devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "token_cipher" BYTEA NOT NULL,
    "platform" "notifications"."PushPlatform" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "push_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "push_devices_token_hash_key" ON "notifications"."push_devices"("token_hash");

-- CreateIndex
CREATE INDEX "push_devices_user_id_last_seen_at_idx" ON "notifications"."push_devices"("user_id", "last_seen_at" DESC);
