'use client';

import { NotificationsPanel } from '@/components/dashboard/NotificationsPanel';
import { StudentSchedulePanel } from '@/components/dashboard/StudentSchedulePanel';

/**
 * Student dashboard — the student's own exam schedule (GET /me/exam-schedule:
 * date, time, room and seat once seating is final, attendance afterwards) and
 * their recent notifications (GET /me/notifications). Both are self-scoped.
 */
export default function StudentDashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold text-text">Student Dashboard</h1>
      <StudentSchedulePanel />
      <NotificationsPanel />
    </div>
  );
}
