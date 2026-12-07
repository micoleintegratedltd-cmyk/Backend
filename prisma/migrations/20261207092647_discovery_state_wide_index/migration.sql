-- CreateIndex
CREATE INDEX "provider_listings_state_wide_idx" ON "discovery"."provider_listings"("base_state") WHERE (travel_state_wide);

