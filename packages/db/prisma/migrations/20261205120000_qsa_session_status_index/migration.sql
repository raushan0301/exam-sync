-- Seating, room sizing and the roster find a session's students by (exam_session_id, status[, quiz_id]).
-- The new index also serves lookups by exam_session_id alone, so the old single-column index is dropped.
DROP INDEX "quiz_student_assignments_exam_session_id_idx";

CREATE INDEX "quiz_student_assignments_exam_session_id_status_quiz_id_idx" ON "quiz_student_assignments"("exam_session_id", "status", "quiz_id");
