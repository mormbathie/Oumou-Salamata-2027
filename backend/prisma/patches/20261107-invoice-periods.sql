-- Nullable metadata only: never infer periods or rewrite historical money.
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "billingMonth" TEXT;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "includedTuitionMonth" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_active_tuition_period_unique" ON "Invoice" ("studentId", "academicYearId", "type", "billingMonth") WHERE "cancelledAt" IS NULL AND "type" = 'TUITION' AND "billingMonth" IS NOT NULL;
