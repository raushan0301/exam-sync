-- Why a seat is out of use (damaged, under maintenance, reserved, other). Existing inactive seats keep no reason
-- and are shown simply as "Inactive".
CREATE TYPE "SeatInactiveReason" AS ENUM ('DAMAGED', 'MAINTENANCE', 'RESERVED', 'OTHER');
ALTER TABLE "room_seats" ADD COLUMN "inactive_reason" "SeatInactiveReason";
