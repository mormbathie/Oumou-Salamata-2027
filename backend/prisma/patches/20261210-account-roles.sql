-- Several roles per account: additive column; accounts created before keep their single role in the list.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "roles" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "User" SET "roles" = ARRAY["role"::text] WHERE "roles" IS NULL OR cardinality("roles") = 0;
