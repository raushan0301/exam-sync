'use client';

import { NotificationsInbox } from '@/components/notifications/NotificationsInbox';

/** Screen 29 — the student inbox: seat, schedule-change and permission notices (self-scoped). */
export default function StudentNotificationsPage() {
  return <NotificationsInbox role="STUDENT" />;
}
