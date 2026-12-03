-- Faculty can withdraw a pending suspension request (kept as WITHDRAWN for the record); admins are told.
ALTER TYPE "SuspensionRequestStatus" ADD VALUE 'WITHDRAWN';

ALTER TYPE "NotificationEventType" ADD VALUE 'SUSPENSION_WITHDRAWN';
