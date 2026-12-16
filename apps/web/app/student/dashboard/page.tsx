'use client';

import Link from 'next/link';
import { Ban, CalendarClock, ChevronRight, Clock3, Hourglass, IdCard, Map as MapIcon } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/components/ui/utils';
import { StudentPageHeader, studentContent } from '@/components/shell/StudentShell';
import { Chip, CodeChip, DateBlock, ExamStateChip } from '@/components/student/StudentBits';
import { useMyExamSchedule } from '@/lib/queries/useMyExamSchedule';
import { useStudentProfile } from '@/lib/queries/useStudentProfile';
import { useNotifications } from '@/lib/queries/useNotifications';
import { mapError } from '@/lib/error-mapping';
import { describeNotification } from '@/lib/notification-text';
import { notificationTime } from '@/lib/notification-time';
import { useNow } from '@/lib/useNow';
import {
  countdownLabel,
  detainReasonText,
  examHref,
  examKey,
  examState,
  examToday,
  formatExamDate,
  splitSchedule,
  timeRange,
} from '@/lib/student-exams';
import type { StudentScheduleEntry } from '@/lib/queries/types';
import { seatNameFromLabel, seatNumbersFromLabel } from '@/lib/seat-name';

/** "Row 3 · Column 12" as two big numbers under small labels, so it stays tidy on a narrow phone. */
function SeatPosition({ label }: { label: string | null }) {
  const n = seatNumbersFromLabel(label);
  const name = seatNameFromLabel(label);
  return (
    <div className="mt-1 text-center" data-testid="next-exam-seat">
      <span className={n ? 'sr-only' : 'tabular-nums text-xl font-semibold'}>{name}</span>
      {n && (
        <div className="flex justify-center gap-3 sm:gap-5" aria-hidden="true">
          {[
            ['Row', n.row],
            ['Column', n.seat],
          ].map(([what, value]) => (
            <span key={what} className="flex flex-col items-center">
              <span className="tabular-nums text-[clamp(1.5rem,8vw,2.25rem)] font-semibold leading-tight">{value}</span>
              <span className="text-2xs text-primary-100">{what}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The next exam, large: countdown, subject, when, and the room + seat to walk to — or why there is no seat. */
function NextExamHero({ entry, now }: { entry: StudentScheduleEntry; now: number }) {
  const state = examState(entry, now);
  const countdown = countdownLabel(entry, now);
  const denied = state === 'NOT_PERMITTED';
  const seated = (state === 'SEAT_ASSIGNED' || state === 'IN_PROGRESS') && entry.room && entry.seatLabel;
  return (
    <section
      aria-label="Next exam"
      data-testid="next-exam"
      className={cn('rounded-2xl border bg-surface p-5 shadow-md sm:p-7', denied ? 'border-danger-border' : 'border-border')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {countdown ? (
          <Chip tone="info" icon={<Clock3 size={12} aria-hidden="true" />}>
            <span data-testid="next-exam-countdown">{countdown}</span>
          </Chip>
        ) : (
          <span />
        )}
        <ExamStateChip state={state} />
      </div>

      {/* Wraps by the card's own width, not the window's: the sidebar and side column can leave it narrow on a laptop. */}
      <div className={cn('mt-4 flex gap-5', seated ? 'flex-wrap items-center' : 'flex-col')}>
        <div className={cn('min-w-0', seated && 'grow-[999] basis-[280px]')}>
          <p className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
            <CodeChip code={entry.quiz.subjectCode} />
            {entry.quiz.subjectName}
          </p>
          <h2 className="mt-2 text-2xl font-semibold leading-tight text-text sm:text-3xl">{entry.quiz.title}</h2>
          <p className="mt-1 tabular-nums text-sm text-text">
            {formatExamDate(entry.sessionDate, 'medium')} · {timeRange(entry)} IST
          </p>
        </div>

        {seated ? (
          <div className="grid min-w-0 grow basis-[380px] grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-3">
            <div className="min-w-0 rounded-lg bg-neutral-100 px-3 py-3 sm:px-4">
              <p className="text-2xs font-semibold uppercase tracking-wide text-text-muted">Room</p>
              <p
                className="mt-1 whitespace-nowrap tabular-nums text-[clamp(1.375rem,8vw,2.25rem)] font-semibold leading-tight text-text"
                data-testid="next-exam-room"
              >
                {entry.room!.roomNumber}
              </p>
              <p className="mt-1 text-xs leading-snug text-text-muted">
                {entry.room!.building} · Floor {entry.room!.floor}
              </p>
            </div>
            <div className="flex flex-col items-center justify-center rounded-lg bg-primary-900 px-2 py-3 text-white sm:px-4">
              <p className="text-2xs font-semibold uppercase tracking-wide text-primary-100">Seat</p>
              <SeatPosition label={entry.seatLabel} />
            </div>
          </div>
        ) : denied ? (
          <div className="rounded-lg bg-danger-bg px-4 py-3 text-sm text-danger-text">
            <p className="flex items-center gap-2 font-semibold">
              <Ban size={16} aria-hidden="true" /> Not permitted for this exam
            </p>
            <p className="mt-1">
              Reason: {detainReasonText(entry) ?? 'Not given'}
              {entry.detained?.note ? ` — ${entry.detained.note}` : ''}
            </p>
            <p className="mt-2 font-medium">Contact the exam cell if you think this is a mistake.</p>
          </div>
        ) : (
          <div
            className={cn(
              'flex items-center gap-2 rounded-lg px-4 py-4 text-sm',
              state === 'WAITLISTED' ? 'bg-warning-bg text-warning-text' : 'bg-neutral-100 text-text-muted',
            )}
          >
            <Hourglass size={16} aria-hidden="true" />
            {state === 'WAITLISTED'
              ? "You're on the waitlist — a seat is confirmed if one frees up."
              : "Seat not assigned yet — you'll get a notification."}
          </div>
        )}
      </div>

      {!denied && (
        <div className="mt-5 flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-sm text-text-muted">
            <IdCard size={16} aria-hidden="true" />
            Arrive 15 minutes early. Carry your ID card.
          </p>
          <Link
            href={examHref(entry)}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-border-strong bg-surface px-4 text-sm font-medium text-text hover:bg-neutral-50 sm:min-h-[36px]"
          >
            <MapIcon size={16} aria-hidden="true" />
            {seated ? 'View room map' : 'View exam details'}
          </Link>
        </div>
      )}
      {denied && (
        <Link href={examHref(entry)} className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:underline">
          View details <ChevronRight size={14} aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}

function UpcomingRow({ entry, now }: { entry: StudentScheduleEntry; now: number }) {
  const state = examState(entry, now);
  const denied = state === 'NOT_PERMITTED';
  return (
    <li>
      <Link
        href={examHref(entry)}
        data-testid="upcoming-exam"
        className={cn(
          'flex items-center gap-3 rounded-lg border bg-surface p-3 shadow-card hover:bg-neutral-50 sm:gap-4 sm:p-4',
          denied ? 'border-danger-border' : 'border-border',
        )}
      >
        <DateBlock date={entry.sessionDate} tone={denied ? 'danger' : 'neutral'} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-text">
            {entry.quiz.subjectCode} · {entry.quiz.title}
          </p>
          <p className="mt-0.5 tabular-nums text-xs text-text-muted">
            {timeRange(entry)}
            {state === 'SEAT_ASSIGNED' && entry.room && (
              <span className="sm:hidden">
                {' '}
                · {entry.room.roomNumber} · {seatNameFromLabel(entry.seatLabel)}
              </span>
            )}
          </p>
        </div>
        {state === 'SEAT_ASSIGNED' && entry.room ? (
          <span className="hidden shrink-0 tabular-nums text-sm text-text sm:block">
            {entry.room.roomNumber} · {seatNameFromLabel(entry.seatLabel)}
          </span>
        ) : (
          <ExamStateChip state={state} />
        )}
      </Link>
    </li>
  );
}

/** Desktop side card: the 7 days from today, exam days dotted. */
function ThisWeek({ upcoming, now }: { upcoming: StudentScheduleEntry[]; now: number }) {
  const today = examToday(now);
  const days = Array.from({ length: 7 }).map((_, i) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
  const examDays = new Set(upcoming.map((e) => e.sessionDate.slice(0, 10)));
  return (
    <section className="rounded-xl border border-border bg-surface p-5 shadow-card" aria-label="This week">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-text">This week</h2>
        <span className="text-xs text-text-muted">
          {new Date(`${today}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })}
        </span>
      </div>
      <ol className="mt-3 grid grid-cols-7 gap-1">
        {days.map((day, i) => {
          const d = new Date(`${day}T00:00:00Z`);
          const has = examDays.has(day);
          return (
            <li
              key={day}
              className={cn(
                'flex flex-col items-center rounded-md py-1.5 text-center',
                i === 0 ? 'bg-primary-900 text-white' : has ? 'bg-primary-50 text-primary-900' : 'bg-neutral-50 text-text-muted',
              )}
              aria-label={`${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}${has ? ', exam' : ''}`}
            >
              <span className="text-2xs font-medium">{d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })}</span>
              <span className="tabular-nums text-sm font-semibold">{d.getUTCDate()}</span>
              <span className={cn('mt-0.5 h-1 w-1 rounded-full', has ? (i === 0 ? 'bg-white' : 'bg-primary-800') : 'bg-transparent')} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function RecentNotifications() {
  const { data, isLoading } = useNotifications({ limit: 3 });
  const items = data?.items ?? [];
  return (
    <section className="rounded-xl border border-border bg-surface shadow-card" aria-label="Recent notifications">
      <div className="flex items-center justify-between px-5 pb-1 pt-4">
        <h2 className="text-sm font-semibold text-text">Recent notifications</h2>
        <Link href="/student/notifications" className="text-xs font-medium text-primary-700 hover:underline">
          View all
        </Link>
      </div>
      {isLoading ? (
        <div className="flex flex-col gap-2 p-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : items.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-text-muted">No notifications yet</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((n) => {
            const { title, body } = describeNotification(n.eventType, n.payload);
            return (
              <li key={n.id} className="flex gap-2 px-4 py-3">
                <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-primary-800')} />
                <div className="min-w-0">
                  <p className={cn('text-sm text-text', !n.readAt && 'font-semibold')}>{title}</p>
                  <p className="line-clamp-1 text-xs text-text-muted">
                    {body} · {notificationTime(n.createdAt)}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * Screen 26 — "My exams", the student home: the next exam as a hero (room + seat, or why there is none), the other
 * upcoming exams, and on desktop a week strip and recent notifications. Past exams have their own page.
 * Data: GET /me/exam-schedule and GET /me/student-profile (both self-scoped).
 */
export default function StudentDashboardPage() {
  const now = useNow();
  const schedule = useMyExamSchedule();
  const profile = useStudentProfile();
  const firstName = profile.data?.name.trim().split(/\s+/)[0];
  const { upcoming } = splitSchedule(schedule.data ?? [], now);
  const [next, ...later] = upcoming;

  return (
    <>
      <StudentPageHeader
        title={firstName ? `Hi, ${firstName}` : 'Hi there'}
        subtitle={formatExamDate(examToday(now))}
        aside={
          profile.data && (
            <span className="rounded border border-border bg-neutral-50 px-2 py-0.5 font-mono text-xs text-text">{profile.data.rollNumber}</span>
          )
        }
      />
      <div className={studentContent}>
        <h2 className="sr-only">My exams</h2>
        {schedule.isLoading ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-56 w-full rounded-xl" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : schedule.isError ? (
          <ErrorState
            title={mapError(schedule.error).title}
            description={mapError(schedule.error).description}
            onRetry={() => schedule.refetch()}
            retrying={schedule.isFetching}
          />
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="flex min-w-0 flex-col gap-6">
              {next ? (
                <NextExamHero entry={next} now={now} />
              ) : (
                <div className="rounded-2xl border border-border bg-surface py-6 shadow-card">
                  <EmptyState
                    icon={<CalendarClock size={28} />}
                    title="No exams scheduled"
                    description="When you're added to an exam you'll see it here."
                    action={
                      (schedule.data?.length ?? 0) > 0 ? (
                        <Link href="/student/past" className="text-sm font-medium text-primary-700 hover:underline">
                          See past exams
                        </Link>
                      ) : undefined
                    }
                  />
                </div>
              )}

              {later.length > 0 && (
                <section aria-label="Upcoming exams" className="flex flex-col gap-3">
                  <h2 className="text-lg font-semibold text-text">Upcoming</h2>
                  <ul className="flex flex-col gap-2.5">
                    {later.map((e) => (
                      <UpcomingRow key={examKey(e)} entry={e} now={now} />
                    ))}
                  </ul>
                </section>
              )}
            </div>
            <div className="hidden flex-col gap-4 lg:flex">
              <ThisWeek upcoming={upcoming} now={now} />
              <RecentNotifications />
            </div>
          </div>
        )}
      </div>
    </>
  );
}
