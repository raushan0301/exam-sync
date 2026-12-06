'use client';

import { NotificationsPanel } from '@/components/dashboard/NotificationsPanel';
import { StudentSchedulePanel } from '@/components/dashboard/StudentSchedulePanel';

/**
 * Student home — "My exams": the next exam with its room and seat, other upcoming exams, past exams with attendance
 * (GET /me/exam-schedule), then recent notifications (GET /me/notifications). Both are self-scoped. A single narrow
 * column: students mostly open this on a phone on the way to the exam hall.
 */
export default function StudentDashboardPage() {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-text">My exams</h1>
        <p className="mt-1 text-sm text-text-muted">Your room and seat appear here once seating is finalized.</p>
      </div>
      <StudentSchedulePanel />
      <NotificationsPanel limit={5} />
    </div>
  );
}
