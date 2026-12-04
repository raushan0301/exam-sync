'use client';

import { CalendarClock, MapPin } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Badge, type BadgeColor } from '@/components/ui/Badge';
import { SkeletonText } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { useMyExamSchedule } from '@/lib/queries/useMyExamSchedule';
import { mapError } from '@/lib/error-mapping';
import { formatTimeRange } from '@/lib/format-time';
import { DETAIN_REASON_LABELS, type AttendanceStatus, type StudentScheduleEntry } from '@/lib/queries/types';

const ATTENDANCE: Record<AttendanceStatus, { label: string; color: BadgeColor }> = {
  PRESENT: { label: 'Present', color: 'success' },
  ABSENT: { label: 'Absent', color: 'danger' },
  LATE: { label: 'Late', color: 'warning' },
  EXCUSED: { label: 'Excused', color: 'neutral' },
  MEDICAL: { label: 'Medical', color: 'neutral' },
  OTHER: { label: 'Other', color: 'neutral' },
};

function formatDay(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? date
    : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

const header = <h2 className="text-sm font-semibold text-text">My Schedule</h2>;

/** Where the student sits, or why there is no seat yet. */
function Placement({ entry }: { entry: StudentScheduleEntry }) {
  if (entry.detained) {
    const reason = entry.detained.reason ? DETAIN_REASON_LABELS[entry.detained.reason] : null;
    return (
      <p className="text-sm text-danger-text">
        You are not permitted to sit this exam{reason ? ` — ${reason}` : ''}
        {entry.detained.note ? `: ${entry.detained.note}` : '.'} Contact your faculty if this is wrong.
      </p>
    );
  }
  if (entry.assignmentStatus === 'WAITLISTED') {
    return <p className="text-sm text-warning-text">You are on the waitlist — a seat will be confirmed if one frees up.</p>;
  }
  if (entry.room && entry.seatLabel) {
    return (
      <p className="flex items-center gap-1.5 text-sm font-medium text-text">
        <MapPin size={14} aria-hidden />
        Room {entry.room.building}-{entry.room.roomNumber} (floor {entry.room.floor}) · Seat {entry.seatLabel}
      </p>
    );
  }
  return <p className="text-sm text-text-muted">Room and seat not assigned yet — they appear here once seating is final.</p>;
}

function ExamRow({ entry, past }: { entry: StudentScheduleEntry; past: boolean }) {
  return (
    <li className="flex flex-col gap-1 border-b border-border py-3 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-text">
          {entry.quiz.title} <span className="font-normal text-text-muted">· {entry.quiz.subjectCode} {entry.quiz.subjectName}</span>
        </p>
        {entry.sessionStatus === 'IN_PROGRESS' && <Badge color="info">In progress</Badge>}
        {past && entry.attendanceStatus && (
          <Badge color={ATTENDANCE[entry.attendanceStatus].color}>{ATTENDANCE[entry.attendanceStatus].label}</Badge>
        )}
        {past && !entry.attendanceStatus && !entry.detained && <Badge color="neutral">Attendance not recorded</Badge>}
      </div>
      <p className="text-sm text-text-muted">
        {formatDay(entry.sessionDate)} · {formatTimeRange(entry.startTime, entry.endTime)}
        {entry.quiz.durationMinutes ? ` · ${entry.quiz.durationMinutes} min` : ''}
      </p>
      {!past && <Placement entry={entry} />}
      {past && entry.detained && <Placement entry={entry} />}
    </li>
  );
}

/** The student's own exams — upcoming (soonest first) with room and seat, then past ones with attendance. */
export function StudentSchedulePanel() {
  const { data, isLoading, isError, error, refetch, isFetching } = useMyExamSchedule();

  if (isLoading) {
    return (
      <Card header={header}>
        <SkeletonText lines={4} />
      </Card>
    );
  }
  if (isError) {
    const mapped = mapError(error);
    return (
      <Card header={header}>
        <ErrorState title={mapped.title} description={mapped.description} onRetry={() => refetch()} retrying={isFetching} />
      </Card>
    );
  }

  const entries = data ?? [];
  // The API returns newest first; upcoming reads best soonest first.
  const upcoming = entries.filter((e) => e.sessionStatus !== 'COMPLETED').reverse();
  const past = entries.filter((e) => e.sessionStatus === 'COMPLETED');

  if (entries.length === 0) {
    return (
      <Card header={header}>
        <EmptyState
          icon={<CalendarClock size={28} />}
          title="No exams scheduled"
          description="When you are assigned to an exam, its date, time, room and seat appear here."
        />
      </Card>
    );
  }

  return (
    <Card header={header}>
      <div className="flex flex-col gap-4">
        <section aria-label="Upcoming exams">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Upcoming</h3>
          {upcoming.length === 0 ? (
            <p className="py-3 text-sm text-text-muted">No upcoming exams.</p>
          ) : (
            <ul>
              {upcoming.map((e) => (
                <ExamRow key={`${e.examSessionId}:${e.quiz.id}`} entry={e} past={false} />
              ))}
            </ul>
          )}
        </section>
        {past.length > 0 && (
          <section aria-label="Past exams">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Past</h3>
            <ul>
              {past.map((e) => (
                <ExamRow key={`${e.examSessionId}:${e.quiz.id}`} entry={e} past />
              ))}
            </ul>
          </section>
        )}
      </div>
    </Card>
  );
}
