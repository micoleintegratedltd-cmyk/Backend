-- A suspended case is closed, so the provider can apply again if the suspension is lifted.
DROP INDEX "verification"."cases_one_open_per_subject";
CREATE UNIQUE INDEX "cases_one_open_per_subject" ON "verification"."cases"("subject_id") WHERE (status NOT IN ('approved', 'rejected', 'suspended'));
