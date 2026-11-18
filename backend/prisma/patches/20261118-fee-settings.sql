-- Add prospective price settings without updating any financial history.
CREATE TABLE IF NOT EXISTS "SchoolFeeSettings" ("academicYearId" TEXT NOT NULL PRIMARY KEY REFERENCES "AcademicYear"("id") ON DELETE CASCADE ON UPDATE CASCADE, "revision" INTEGER NOT NULL DEFAULT 1, "config" TEXT NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL);
