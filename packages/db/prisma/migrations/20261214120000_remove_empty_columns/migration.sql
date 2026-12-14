-- The "leave every second seat column empty" option is gone: seating now spreads students out on its own when a room
-- has spare seats. Drop the stored answers and the request reason that only existed for it.

ALTER TABLE "quizzes" DROP COLUMN IF EXISTS "empty_columns_planned";
ALTER TABLE "exam_sessions" DROP COLUMN IF EXISTS "empty_columns_planned";
ALTER TABLE "exam_session_room_requests" DROP COLUMN IF EXISTS "empty_columns";

-- Requests raised only because empty columns did not fit become "OTHER", then the enum value is removed.
UPDATE "exam_session_room_requests" SET "trigger" = 'OTHER' WHERE "trigger" = 'NO_ROOM_FOR_EMPTY_COLUMNS';
ALTER TYPE "RoomRequestTrigger" RENAME TO "RoomRequestTrigger_old";
CREATE TYPE "RoomRequestTrigger" AS ENUM ('TOO_MANY_STUDENTS', 'OTHER');
ALTER TABLE "exam_session_room_requests"
  ALTER COLUMN "trigger" TYPE "RoomRequestTrigger" USING ("trigger"::text::"RoomRequestTrigger");
DROP TYPE "RoomRequestTrigger_old";
