-- Holidays and exam periods (MST, EST, Diwali break…) the admin puts on the exam calendar. New table only.
CREATE TYPE "CalendarEntryKind" AS ENUM ('HOLIDAY', 'EXAM_PERIOD');

CREATE TABLE "calendar_entries" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "kind" "CalendarEntryKind" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "calendar_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "calendar_entries_dates_in_order" CHECK ("end_date" >= "start_date")
);

CREATE INDEX "calendar_entries_start_date_end_date_idx" ON "calendar_entries"("start_date", "end_date");
