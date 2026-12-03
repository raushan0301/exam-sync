-- CreateEnum
CREATE TYPE "DetainReason" AS ENUM ('ATTENDANCE_SHORTAGE', 'FEE_DUES', 'DISCIPLINARY', 'OTHER');

-- AlterEnum
ALTER TYPE "NotificationEventType" ADD VALUE 'STUDENT_DETAINED';
ALTER TYPE "NotificationEventType" ADD VALUE 'STUDENT_DETAIN_LIFTED';

-- AlterTable
ALTER TABLE "quiz_student_assignments" ADD COLUMN "detained_at" TIMESTAMP(3),
ADD COLUMN "detain_reason" "DetainReason",
ADD COLUMN "detain_note" TEXT,
ADD COLUMN "detained_by_user_id" UUID;
