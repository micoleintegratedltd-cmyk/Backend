-- CreateIndex
CREATE UNIQUE INDEX "data_keys_one_active" ON "platform"."data_keys"("active") WHERE (active);
