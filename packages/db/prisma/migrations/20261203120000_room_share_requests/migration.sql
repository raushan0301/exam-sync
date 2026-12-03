-- CreateEnum
CREATE TYPE "RoomShareStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationEventType" ADD VALUE 'ROOM_SHARE_REQUESTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'ROOM_SHARE_ACCEPTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'ROOM_SHARE_DECLINED';
ALTER TYPE "NotificationEventType" ADD VALUE 'ROOM_SHARE_CLOSED';

-- CreateTable
CREATE TABLE "room_share_requests" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "requester_quiz_id" UUID NOT NULL,
    "requester_faculty_id" UUID NOT NULL,
    "owner_quiz_id" UUID NOT NULL,
    "owner_faculty_id" UUID NOT NULL,
    "status" "RoomShareStatus" NOT NULL DEFAULT 'PENDING',
    "seats_requested" INTEGER NOT NULL,
    "share_date" DATE NOT NULL,
    "start_time" TIME NOT NULL,
    "end_time" TIME NOT NULL,
    "decline_reason" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "room_share_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "room_share_requests_owner_faculty_id_status_idx" ON "room_share_requests"("owner_faculty_id", "status");

-- CreateIndex
CREATE INDEX "room_share_requests_requester_quiz_id_status_idx" ON "room_share_requests"("requester_quiz_id", "status");

-- CreateIndex
CREATE INDEX "room_share_requests_owner_quiz_id_status_idx" ON "room_share_requests"("owner_quiz_id", "status");

-- CreateIndex
CREATE INDEX "room_share_requests_room_id_status_idx" ON "room_share_requests"("room_id", "status");

-- AddForeignKey
ALTER TABLE "room_share_requests" ADD CONSTRAINT "room_share_requests_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_share_requests" ADD CONSTRAINT "room_share_requests_requester_quiz_id_fkey" FOREIGN KEY ("requester_quiz_id") REFERENCES "quizzes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_share_requests" ADD CONSTRAINT "room_share_requests_requester_faculty_id_fkey" FOREIGN KEY ("requester_faculty_id") REFERENCES "faculty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_share_requests" ADD CONSTRAINT "room_share_requests_owner_quiz_id_fkey" FOREIGN KEY ("owner_quiz_id") REFERENCES "quizzes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_share_requests" ADD CONSTRAINT "room_share_requests_owner_faculty_id_fkey" FOREIGN KEY ("owner_faculty_id") REFERENCES "faculty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Two exams may now share one room at overlapping times (seat-counted, with the first faculty's agreement), so the
-- "one session per room at a time" exclusion constraint (BR-018) is replaced by application checks under a row lock
-- on the room (RoomHoldsService / ConflictEngineService).
ALTER TABLE "exam_session_rooms" DROP CONSTRAINT IF EXISTS "exam_session_rooms_no_overlap";

-- Rooms already shared before this feature (seat holds of two approved quizzes of different faculty overlapping in
-- one room) count as already agreed: the later hold's quiz is the asker, the earlier one the owner.
INSERT INTO "room_share_requests" (
  "id", "room_id", "requester_quiz_id", "requester_faculty_id", "owner_quiz_id", "owner_faculty_id", "status",
  "seats_requested", "share_date", "start_time", "end_time", "decided_at", "created_at", "updated_at"
)
SELECT DISTINCT ON (later.room_id, later.quiz_id, earlier.quiz_id)
  gen_random_uuid(), later.room_id, later.quiz_id, lq.created_by_faculty_id, earlier.quiz_id, eq.created_by_faculty_id,
  'ACCEPTED', later.seats_held, later.hold_date, later.start_time, later.end_time, now(), now(), now()
FROM "room_holds" later
JOIN "room_holds" earlier
  ON earlier.room_id = later.room_id
 AND earlier.hold_date = later.hold_date
 AND earlier.start_time < later.end_time
 AND earlier.end_time > later.start_time
 AND earlier.quiz_id <> later.quiz_id
 AND earlier.created_at < later.created_at
JOIN "quizzes" lq ON lq.id = later.quiz_id
JOIN "quizzes" eq ON eq.id = earlier.quiz_id
WHERE later.status = 'ACTIVE' AND earlier.status = 'ACTIVE'
  AND lq.created_by_faculty_id <> eq.created_by_faculty_id
ORDER BY later.room_id, later.quiz_id, earlier.quiz_id, earlier.created_at;
