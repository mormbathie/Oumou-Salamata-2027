-- Arabic report cards: a pupil may have a French and an Arabic report card for the same term. The unique key
-- gains "track" (existing report cards are French). Additive and safe to run twice.
ALTER TABLE "ReportCard" ADD COLUMN IF NOT EXISTS "track" TEXT NOT NULL DEFAULT 'FR';
DROP INDEX IF EXISTS "ReportCard_studentId_classroomId_academicYearId_term_key";
CREATE UNIQUE INDEX IF NOT EXISTS "ReportCard_studentId_classroomId_academicYearId_term_track_key" ON "ReportCard"("studentId", "classroomId", "academicYearId", "term", "track");
