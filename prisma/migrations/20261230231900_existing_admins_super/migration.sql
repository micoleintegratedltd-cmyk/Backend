-- Admins made before roles existed could use everything, so they keep that as super admins.
UPDATE "identity"."users" AS u
SET "admin_roles" = ARRAY['super_admin']::"identity"."AdminRole"[]
WHERE EXISTS (
  SELECT 1 FROM "identity"."user_roles" AS r WHERE r."user_id" = u."id" AND r."role" = 'admin'
);
