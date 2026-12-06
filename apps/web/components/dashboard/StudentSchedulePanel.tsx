'use client';

import { useEffect, useState } from 'react';
import { CalendarClock, Info } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { SkeletonText } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { cn } from '@/components/ui';
import { roomLabel } from '@/components/exam-session/SessionOverview';
import { useMyExamSchedule } from '@/lib/queries/useMyExamSchedule';
import { mapError } from '@/lib/error-mapping';
import { formatTimeRange } from '@/lib/format-time';
import { examInstant } from '@/lib/exam-clock';
import { DETAIN_REASON_LABELS, type AttendanceStatus, type StudentScheduleEntry } from '@/lib/queries/types';

const ATTENDANCE: Record<AttendanceStatus, { label: string; className: string }> = {
  PRESENT: { label: 'Present', className: 'bg-success-bg text-success-text' },
  ABSENT: { label: 'Absent', className: 'bg-danger-bg text-danger-text' },
  LATE: { label: 'Late', className: 'bg-warning-bg text-warning-text' },
  EXCUSED: { label: 'Excused', className: 'bg-neutral-100 text-text-muted' },
  MEDICAL: { label: 'Medical', className: 'bg-neutral-100 text-text-muted' },
  OTHER: { label: 'Other', className: 'bg-neutral-100 text-text-muted' },
};

/** "Mon, 14 Dec" (with the year when it is not this year). */
function formatDay(date: string, weekday = true): string {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-IN', {
    ...(weekday ? { weekday: 'short' } : {}),
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** "In 8 days", "In 3 h 20 min", "In 12 min", "Now" — how long until the exam starts. */
export function startsIn(entry: StudentScheduleEntry, now: number): string | null {
  const start = examInstant(entry.sessionDate, entry.startTime);
  const end = examInstant(entry.sessionDate, entry.endTime);
  if (!start) return null;
  const ms = start.getTime() - now;
  if (ms <= 0) return end && now < end.getTime() ? 'Now' : null;
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `In ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `In ${hours} h ${minutes % 60} min`;
  const days = Math.floor(hours / 24);
  return `In ${days} day${days === 1 ? '' : 's'}`;
}

const seated = (e: StudentScheduleEntry) => !e.detained && !!e.room && !!e.seatLabel;

/** Why there is no seat, or null when there is one. */
function noSeatReason(entry: StudentScheduleEntry): { text: string; tone: 'danger' | 'warning' | 'muted' } | null {
  if (entry.detained) {
    const reason = entry.detained.reason ? DETAIN_REASON_LABELS[entry.detained.reason] : null;
    return {
      text: `You are not permitted to sit this exam${reason ? ` — ${reason}` : ''}${entry.detained.note ? `: ${entry.detained.note}` : '.'} Contact your faculty if this is wrong.`,
      tone: 'danger',
    };
  }
  if (entry.assignmentStatus === 'WAITLISTED')
    return { text: 'You are on the waitlist — a seat will be confirmed if one frees up.', tone: 'warning' };
  if (!seated(entry)) return { text: 'Your seat will appear here once seating is finalized.', tone: 'warning' };
  return null;
}

/** The next exam, large: subject, date, time, countdown, and the room and seat to walk to. */
function NextExamCard({ entry, now }: { entry: StudentScheduleEntry; now: number }) {
  const countdown = startsIn(entry, now);
  const reason = noSeatReason(entry);
  return (
    <section aria-label="Next exam" className="overflow-hidden rounded-2xl bg-primary-900 p-5 text-white shadow-card" data-testid="next-exam">
      <div className="flex items-center justify-between gap-2">
        {entry.detained ? (
          <span className="rounded bg-danger-bg px-2 py-0.5 text-xs font-semibold text-danger-text">Not permitted</span>
        ) : reason ? (
          <span className="rounded bg-warning-bg px-2 py-0.5 text-xs font-semibold text-warning-text">Seating pending</span>
        ) : (
          <span className="rounded bg-success-bg px-2 py-0.5 text-xs font-semibold text-success-text">Seat assigned</span>
        )}
        {countdown && (
          <span className="font-mono text-xs text-primary-100" data-testid="next-exam-countdown">
            {countdown}
          </span>
        )}
      </div>
      <h2 className="mt-3 text-xl font-semibold leading-tight">{entry.quiz.title}</h2>
      <p className="mt-1 text-sm text-primary-100">
        {entry.quiz.subjectCode} · {formatDay(entry.sessionDate)} ·{' '}
        <span className="font-mono">{formatTimeRange(entry.startTime, entry.endTime)}</span>
      </p>

      {reason ? (
        <p
          className={cn(
            'mt-4 rounded-xl px-4 py-3 text-sm font-medium',
            reason.tone === 'danger' ? 'bg-danger-bg text-danger-text' : 'bg-white/10 text-white',
          )}
        >
          {reason.text}
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-2 divide-x divide-border rounded-xl bg-surface text-text">
          <div className="px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Room</p>
            <p className="mt-1 font-mono text-3xl font-semibold" data-testid="next-exam-room">
              {roomLabel(entry.room!)}
            </p>
            <p className="mt-0.5 text-xs text-text-muted">
              {entry.room!.building} · floor {entry.room!.floor}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Seat</p>
            <p className="mt-1 font-mono text-3xl font-semibold" data-testid="next-exam-seat">
              {entry.seatLabel}
            </p>
          </div>
        </div>
      )}

      {!entry.detained && (
        <p className="mt-4 flex items-center gap-2 text-xs text-primary-100">
          <Info size={14} aria-hidden="true" />
          Arrive 15 min early · Bring your student ID card
        </p>
      )}
    </section>
  );
}

function UpcomingRow({ entry }: { entry: StudentScheduleEntry }) {
  const reason = noSeatReason(entry);
  return (
    <li className="rounded-xl border border-border bg-surface p-4 shadow-sm" data-testid="upcoming-exam">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-text">
          {entry.quiz.title} <span className="font-normal text-text-muted">· {entry.quiz.subjectCode}</span>
        </p>
        <span className="shrink-0 text-xs text-text-muted">{formatDay(entry.sessionDate, false)}</span>
      </div>
      <p className="mt-1 font-mono text-xs text-text-muted">{formatTimeRange(entry.startTime, entry.endTime)}</p>
      {reason ? (
        <p className={cn('mt-2 text-xs', reason.tone === 'danger' ? 'text-danger-text' : 'text-warning-text')}>{reason.text}</p>
      ) : (
        <p className="mt-2 font-mono text-xs font-medium text-text">
          Room {roomLabel(entry.room!)} · Seat {entry.seatLabel}
        </p>
      )}
    </li>
  );
}

function PastRow({ entry }: { entry: StudentScheduleEntry }) {
  const where = entry.room && entry.seatLabel ? ` · ${roomLabel(entry.room)} · ${entry.seatLabel}` : '';
  const att = entry.attendanceStatus ? ATTENDANCE[entry.attendanceStatus] : null;
  return (
    <li className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm" data-testid="past-exam">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-text">{entry.quiz.title}</p>
        <p className="mt-0.5 font-mono text-xs text-text-muted">
          {formatDay(entry.sessionDate, false)}
          {where}
        </p>
      </div>
      {entry.detained ? (
        <span className="shrink-0 rounded bg-danger-bg px-2 py-0.5 text-xs font-medium text-danger-text">Not permitted</span>
      ) : att ? (
        <span className={cn('shrink-0 rounded px-2 py-0.5 text-xs font-medium', att.className)}>{att.label}</span>
      ) : (
        <span className="shrink-0 rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-text-muted">Not recorded</span>
      )}
    </li>
  );
}

const sectionTitle = 'text-base font-semibold text-text';

/**
 * "My exams": the next exam as a large card (countdown, room and seat in big type, or why there is no seat yet), then
 * the other upcoming exams and the past ones with their attendance. Data: GET /me/exam-schedule (self-scoped).
 */
export function StudentSchedulePanel() {
  const { data, isLoading, isError, error, refetch, isFetching } = useMyExamSchedule();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (isLoading) {
    return (
      <Card>
        <SkeletonText lines={4} />
      </Card>
    );
  }
  if (isError) {
    const mapped = mapError(error);
    return (
      <Card>
        <ErrorState title={mapped.title} description={mapped.description} onRetry={() => refetch()} retrying={isFetching} />
      </Card>
    );
  }

  const entries = data ?? [];
  if (entries.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<CalendarClock size={28} />}
          title="No exams scheduled"
          description="When you are assigned to an exam, its date, time, room and seat appear here."
        />
      </Card>
    );
  }

  // The API returns newest first; upcoming reads best soonest first.
  const upcoming = entries.filter((e) => e.sessionStatus !== 'COMPLETED').reverse();
  const past = entries.filter((e) => e.sessionStatus === 'COMPLETED');
  const [next, ...later] = upcoming;

  return (
    <div className="flex flex-col gap-6">
      {next ? (
        <NextExamCard entry={next} now={now} />
      ) : (
        <p className="rounded-xl border border-dashed border-border bg-surface p-4 text-sm text-text-muted">No upcoming exams.</p>
      )}

      {later.length > 0 && (
        <section aria-label="Upcoming exams" className="flex flex-col gap-3">
          <h2 className={sectionTitle}>Upcoming</h2>
          <ul className="flex flex-col gap-3">
            {later.map((e) => (
              <UpcomingRow key={`${e.examSessionId}:${e.quiz.id}`} entry={e} />
            ))}
          </ul>
        </section>
      )}

      {past.length > 0 && (
        <section aria-label="Past exams" className="flex flex-col gap-3">
          <h2 className={sectionTitle}>Past exams</h2>
          <ul className="flex flex-col gap-3">
            {past.map((e) => (
              <PastRow key={`${e.examSessionId}:${e.quiz.id}`} entry={e} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
