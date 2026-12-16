'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { ErrorState, SkeletonText, StatusBadge, cn } from '@/components/ui';
import { HeaderChip } from '@/components/exam-session/SectionCard';
import { rowNextStep } from '@/components/exam-session/SessionsBoard';
import { useMyFaculty } from '@/lib/queries/useFaculty';
import { useQuizzes } from '@/lib/queries/useQuizzes';
import { useIncidents } from '@/lib/queries/useIncidents';
import { useInvigilationDuties } from '@/lib/queries/useInvigilationDuties';
import { useExamSessionBoard } from '@/lib/queries/useExamSessionBoard';
import { useRoomShares } from '@/lib/queries/useRoomShares';
import { useNotifications } from '@/lib/queries/useNotifications';
import { describeNotification } from '@/lib/notification-text';
import { formatTime } from '@/lib/format-time';
import { mapError } from '@/lib/error-mapping';
import type { ExamSessionStatus, InvigilatorDuty, QuizStatus } from '@/lib/queries/types';
import { PageHeader } from '@/components/ui/PageHeader';

const BASE = '/faculty/exam-sessions';

/** "2026-12-14" in India time — session dates are the wall-clock date faculty typed. */
function todayIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function greeting(): string {
  const hour = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

function timeRange(start: string, end: string): string {
  return `${formatTime(start)} – ${formatTime(end)}`;
}

function relative(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'Yesterday' : new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

const QUIZ_BAR: { status: QuizStatus; label: string; bar: string }[] = [
  { status: 'DRAFT', label: 'Draft', bar: 'bg-neutral-300' },
  { status: 'SUBMITTED', label: 'Submitted', bar: 'bg-info-text' },
  { status: 'APPROVED', label: 'Approved', bar: 'bg-success-text' },
  { status: 'REJECTED', label: 'Rejected', bar: 'bg-danger-text' },
  { status: 'SUSPENDED', label: 'Suspended', bar: 'bg-warning-text' },
];

const ROLE_LABEL = { LEAD_INVIGILATOR: 'Lead', ASSISTANT_INVIGILATOR: 'Assistant' } as const;

function Panel({ title, aside, children, label }: { title: string; aside?: ReactNode; children: ReactNode; label?: string }) {
  return (
    <section aria-label={label ?? title} className="rounded-xl border border-border bg-surface shadow-sm">
      <header className="flex items-center justify-between gap-3 px-5 pb-2 pt-5">
        <h2 className="text-lg font-semibold text-text">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

function Kpi({ label, value, note, tone = 'neutral', href }: { label: string; value: ReactNode; note: string; tone?: 'neutral' | 'danger' | 'warning'; href: string }) {
  return (
    <Link
      href={href}
      data-testid="faculty-kpi"
      className={cn(
        'flex flex-col bg-surface p-5 transition-colors hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500',
      )}
    >
      <span className="text-sm text-text-muted">{label}</span>
      <span
        className={cn(
          'mt-2 text-3xl font-semibold',
          tone === 'danger' ? 'text-danger-text' : tone === 'warning' ? 'text-warning-text' : 'text-text',
        )}
      >
        {value}
      </span>
      <span className={cn('mt-1 text-xs', tone === 'danger' ? 'font-medium text-danger-text' : 'text-text-muted')}>{note}</span>
    </Link>
  );
}

interface TodayItem {
  key: string;
  /** Room numbers to show: the duty's room, or every room the session uses (empty until rooms are allocated). */
  rooms: string[];
  chip: string;
  chipTone: 'info' | 'success';
  title: string;
  time: string;
  action: { label: string; href: string };
}

function TodayCard({ item, primary }: { item: TodayItem; primary: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm" data-testid="today-item">
      <div
        className={cn(
          'flex min-w-[104px] flex-col items-center rounded-lg px-4 py-2',
          primary ? 'bg-primary-900 text-white' : 'bg-primary-50 text-primary-900',
        )}
      >
        <span className="text-2xs font-semibold uppercase tracking-wide opacity-80">{item.rooms.length > 1 ? 'Rooms' : 'Room'}</span>
        {item.rooms.length === 0 ? (
          <>
            <span className="tabular-nums text-2xl font-semibold">—</span>
            <span className="text-2xs opacity-80">Not allocated yet</span>
          </>
        ) : item.rooms.length === 1 ? (
          <span className="tabular-nums text-2xl font-semibold">{item.rooms[0]}</span>
        ) : (
          <span className="flex flex-col items-center tabular-nums text-sm font-semibold leading-tight" data-testid="today-rooms">
            {item.rooms.slice(0, item.rooms.length > 3 ? 2 : 3).map((r) => (
              <span key={r}>{r}</span>
            ))}
            {item.rooms.length > 3 && <span className="text-2xs font-normal opacity-80">+{item.rooms.length - 2} more</span>}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <HeaderChip tone={item.chipTone}>{item.chip}</HeaderChip>
        <p className="mt-1 truncate text-base font-semibold text-text">{item.title}</p>
        <p className="tabular-nums text-xs text-text-muted">{item.time}</p>
      </div>
      <Link
        href={item.action.href}
        className="inline-flex h-9 items-center rounded-md bg-primary-700 px-4 text-sm font-medium text-white hover:bg-primary-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
      >
        {item.action.label}
      </Link>
    </li>
  );
}

/**
 * Faculty home: today's exams and duties, four counts, a to-do list built from what is waiting on this faculty
 * (rejected quizzes, room-share requests, sessions whose next step is theirs), upcoming sessions and duties, quizzes by
 * status and the latest notifications. Everything comes from existing self-scoped endpoints.
 */
export function FacultyDashboard() {
  const me = useMyFaculty();
  const quizzes = useQuizzes({ all: true });
  const incidents = useIncidents({ all: true });
  const duties = useInvigilationDuties(me.data?.id, { all: true });
  const todayBoard = useExamSessionBoard({ tab: 'today', limit: 10 });
  const upcomingBoard = useExamSessionBoard({ tab: 'upcoming', limit: 20 });
  const needsBoard = useExamSessionBoard({ tab: 'needs_action', limit: 10 });
  const shares = useRoomShares();
  const notifications = useNotifications({ limit: 5 });

  const today = todayIso();
  const quizItems = quizzes.data?.items ?? [];
  const quizCount = (s: QuizStatus) => quizItems.filter((q) => q.status === s).length;
  // A rejected quiz the faculty moved to History no longer needs anything from them.
  const toFix = quizItems.filter((q) => q.status === 'REJECTED' && !q.archivedAt);
  const openIncidents = (incidents.data?.items ?? []).filter((i) => i.status === 'OPEN' || i.status === 'UNDER_REVIEW' || i.status === 'ESCALATED');
  const dutyItems = duties.data?.items ?? [];
  const activeDuties = dutyItems.filter((d) => d.examSession.status !== 'COMPLETED' && d.examSession.status !== 'CANCELLED');
  const pendingShares = (shares.data ?? []).filter((s) => s.direction === 'INCOMING' && s.status === 'PENDING');

  // Today: duties first (they say which room to walk to), then my own sessions that I am not invigilating.
  const todayDuties = activeDuties.filter((d) => d.examSession.sessionDate.slice(0, 10) === today);
  const dutySessionIds = new Set(todayDuties.map((d) => d.examSessionId));
  const todayItems: TodayItem[] = [
    ...todayDuties.map(
      (d: InvigilatorDuty): TodayItem => ({
        key: d.id,
        rooms: [d.room.roomNumber],
        chip: `Invigilating · ${ROLE_LABEL[d.role]}`,
        chipTone: 'info',
        title: d.examSession.name,
        time: timeRange(d.examSession.startTime, d.examSession.endTime),
        action:
          d.examSession.status === 'IN_PROGRESS'
            ? { label: 'Mark attendance', href: `${BASE}/${d.examSessionId}/attendance#room-${d.roomId}` }
            : { label: 'View seating', href: `${BASE}/${d.examSessionId}#section-seating` },
      }),
    ),
    ...(todayBoard.data?.items ?? [])
      .filter((s) => !dutySessionIds.has(s.id) && s.status !== 'CANCELLED')
      .map(
        (s): TodayItem => ({
          key: s.id,
          rooms: s.roomNumbers ?? [],
          chip: 'Your exam',
          chipTone: 'success',
          title: s.name,
          time: `${timeRange(s.startTime, s.endTime)} · ${s.roomCount} room${s.roomCount === 1 ? '' : 's'}`,
          action: { label: s.status === 'IN_PROGRESS' ? 'Open live monitor' : 'Open session', href: `${BASE}/${s.id}` },
        }),
      ),
  ];

  // To-do list: every row is one concrete move with a link.
  const todos: { key: string; tone: 'danger' | 'warning' | 'info'; text: string; action: string; href: string }[] = [
    ...toFix.map((q) => ({ key: `q-${q.id}`, tone: 'danger' as const, text: `Resubmit ‘${q.title}’ — rejected by admin`, action: 'Fix & resubmit', href: `/faculty/quizzes/${q.id}` })),
    ...pendingShares.map((s) => ({
      key: `s-${s.id}`,
      tone: 'warning' as const,
      text: `Respond to room share request from ${s.requesterName} (${s.room.roomNumber}, ${dayLabel(s.shareDate)})`,
      action: 'Review request',
      href: '/faculty/room-shares',
    })),
    ...(needsBoard.data?.items ?? []).flatMap((row) => {
      const step = rowNextStep(row, 'FACULTY', BASE);
      return step.href ? [{ key: `e-${row.id}`, tone: 'info' as const, text: `${step.label} — ${row.name}`, action: step.label, href: step.href }] : [];
    }),
  ];

  // Upcoming: my sessions and my duties elsewhere, soonest first. The board also returns unfinished exams whose day has
  // passed; those go below the coming ones, marked overdue, and are never called "next".
  const isPast = (date: string) => date.slice(0, 10) < today;
  const upcomingRows = upcomingBoard.data?.items ?? [];
  const ownIds = new Set(upcomingRows.map((r) => r.id));
  const upcoming: { key: string; date: string; start: string; title: string; meta: string; status: ExamSessionStatus; href: string }[] = [
    ...upcomingRows.map((r) => ({
      key: r.id,
      date: r.sessionDate,
      start: r.startTime,
      title: r.name,
      meta: `${timeRange(r.startTime, r.endTime)} · ${r.roomCount} room${r.roomCount === 1 ? '' : 's'}`,
      status: r.status,
      href: `${BASE}/${r.id}`,
    })),
    ...activeDuties
      .filter((d) => !ownIds.has(d.examSessionId) && d.examSession.sessionDate.slice(0, 10) > today)
      .map((d) => ({
        key: d.id,
        date: d.examSession.sessionDate,
        start: d.examSession.startTime,
        title: `${d.examSession.name} (Invigilation)`,
        meta: `${timeRange(d.examSession.startTime, d.examSession.endTime)} · ${d.room.roomNumber}`,
        status: d.examSession.status,
        href: '/faculty/invigilation-duties',
      })),
  ]
    .sort((a, b) => Number(isPast(a.date)) - Number(isPast(b.date)) || (a.date + a.start).localeCompare(b.date + b.start))
    .slice(0, 5);
  const next = upcoming.find((u) => u.date.slice(0, 10) > today);

  const total = quizItems.length;
  const isNewFaculty = quizzes.isSuccess && total === 0 && upcomingRows.length === 0 && activeDuties.length === 0;
  const name = me.data?.name;

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-8">
      <PageHeader
        eyebrow="Dashboard"
        title={`${greeting()}${name ? `, ${name}` : ''}`}
        subtitle={new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })}
        actions={
          <>
            <Link
              href={BASE}
              className="inline-flex h-9 items-center rounded-md border border-border bg-surface px-4 text-sm font-medium text-text hover:bg-neutral-50"
            >
              All sessions
            </Link>
            <Link
              href={`${BASE}/new`}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary-700 px-4 text-sm font-medium text-white hover:bg-primary-800"
            >
              <Plus size={16} aria-hidden="true" />
              New exam session
            </Link>
          </>
        }
      />

      <section aria-label="Today" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-semibold text-text">Today</h2>
          {todayItems.length > 0 && (
            <span className="text-xs text-text-muted">
              {todayItems.length} {todayItems.length === 1 ? 'item' : 'items'} scheduled
            </span>
          )}
        </div>
        {todayBoard.isLoading || duties.isLoading ? (
          <SkeletonText lines={2} />
        ) : todayItems.length === 0 ? (
          <p className="text-base text-text-muted" data-testid="today-empty">
            Nothing scheduled today
            {next ? ` · next: ${next.title} on ${dayLabel(next.date)}` : ''}
          </p>
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {todayItems.map((item, i) => (
              <TodayCard key={item.key} item={item} primary={i === 0} />
            ))}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border shadow-sm lg:grid-cols-4">
        <Kpi label="Quizzes awaiting admin" value={quizzes.isLoading ? '–' : quizCount('SUBMITTED')} note="Submitted for approval" href="/faculty/quizzes?status=SUBMITTED" />
        <Kpi
          label="Quizzes needing changes"
          value={quizzes.isLoading ? '–' : toFix.length}
          note={toFix.length > 0 ? 'Rejected · action required' : 'Nothing rejected'}
          tone={toFix.length > 0 ? 'danger' : 'neutral'}
          href="/faculty/quizzes?status=REJECTED"
        />
        <Kpi
          label="Sessions waiting on you"
          value={upcomingBoard.data?.summary.needsAction ?? '–'}
          note="Rooms, seating, attendance"
          tone={(upcomingBoard.data?.summary.needsAction ?? 0) > 0 ? 'warning' : 'neutral'}
          href={`${BASE}?tab=needs_action`}
        />
        <Kpi label="Open incidents reported" value={incidents.isLoading ? '–' : openIncidents.length} note="Open, under review or escalated" href="/faculty/incidents" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel title="Needs your attention" aside={todos.length > 0 ? <HeaderChip tone="warning">{todos.length} {todos.length === 1 ? 'item' : 'items'}</HeaderChip> : undefined}>
            {quizzes.isLoading || needsBoard.isLoading ? (
              <div className="p-5">
                <SkeletonText lines={3} />
              </div>
            ) : quizzes.isError ? (
              <div className="p-5">
                <ErrorState description={mapError(quizzes.error).description} onRetry={() => quizzes.refetch()} retrying={quizzes.isFetching} />
              </div>
            ) : todos.length === 0 ? (
              <p className="px-5 py-6 text-sm text-text-muted">You&apos;re all caught up.</p>
            ) : (
              <ul className="divide-y divide-border">
                {todos.map((t) => (
                  <li key={t.key} className="flex flex-wrap items-center gap-3 px-5 py-3" data-testid="todo-item">
                    <span
                      aria-hidden="true"
                      className={cn('h-2 w-2 shrink-0 rounded-full', t.tone === 'danger' ? 'bg-danger-text' : t.tone === 'warning' ? 'bg-warning-text' : 'bg-info-text')}
                    />
                    <span className="min-w-0 flex-1 text-sm text-text">{t.text}</span>
                    <Link href={t.href} className="text-sm font-semibold text-primary-700 hover:underline">
                      {t.action}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            title="Upcoming"
            aside={
              <Link href={BASE} className="text-sm font-semibold text-primary-700 hover:underline">
                All sessions
              </Link>
            }
          >
            {upcomingBoard.isLoading ? (
              <div className="p-5">
                <SkeletonText lines={3} />
              </div>
            ) : upcoming.length === 0 ? (
              <p className="px-5 py-6 text-sm text-text-muted">No upcoming exams or duties.</p>
            ) : (
              <ul className="divide-y divide-border">
                {upcoming.map((u) => (
                  <li key={u.key} data-testid="upcoming-item">
                    <Link href={u.href} className="flex items-center gap-4 px-5 py-3 hover:bg-neutral-50">
                      <span className="w-16 shrink-0 rounded-md bg-neutral-100 px-2 py-1 text-center tabular-nums text-sm font-semibold text-text">{dayLabel(u.date)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-text">{u.title}</span>
                        <span className="block tabular-nums text-xs text-text-muted">
                          {u.meta}
                          {isPast(u.date) && u.status !== 'IN_PROGRESS' && <span className="font-medium text-warning-text"> · overdue</span>}
                        </span>
                      </span>
                      <StatusBadge status={u.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="flex flex-col gap-6">
          <Panel title="My quizzes by status">
            <div className="p-5" data-testid="quiz-status">
              {quizzes.isLoading ? (
                <SkeletonText lines={2} />
              ) : total === 0 ? (
                <p className="text-sm text-text-muted">No quizzes yet</p>
              ) : (
                <>
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-neutral-100" aria-hidden="true">
                    {QUIZ_BAR.map((s) => {
                      const n = quizCount(s.status);
                      return n ? <span key={s.status} className={s.bar} style={{ width: `${(n / total) * 100}%` }} /> : null;
                    })}
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                    {QUIZ_BAR.map((s) => (
                      <div key={s.status} className="flex justify-between">
                        <dt className="flex items-center gap-2 text-text-muted">
                          <span className={cn('h-2 w-2 rounded-full', s.bar)} aria-hidden="true" />
                          {s.label}
                        </dt>
                        <dd className="tabular-nums font-semibold text-text">{quizCount(s.status)}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              )}
            </div>
          </Panel>

          <Panel
            title="Recent notifications"
            aside={
              <Link href="/faculty/notifications" className="text-sm font-semibold text-primary-700 hover:underline">
                View all
              </Link>
            }
          >
            {notifications.isLoading ? (
              <div className="p-5">
                <SkeletonText lines={3} />
              </div>
            ) : (notifications.data?.items.length ?? 0) === 0 ? (
              <p className="px-5 py-6 text-sm text-text-muted">You&apos;re all caught up.</p>
            ) : (
              <ul className="divide-y divide-border px-5">
                {notifications.data!.items.map((n) => {
                  const { title, body } = describeNotification(n.eventType, n.payload);
                  return (
                    <li key={n.id} className="flex gap-2 py-3 text-sm">
                      <span aria-hidden="true" className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-primary-700')} />
                      <span className="min-w-0">
                        <span className={cn('block', n.readAt ? 'text-text-muted' : 'font-semibold text-text')}>{title}</span>
                        {body && <span className="line-clamp-2 block text-xs text-text-muted">{body}</span>}
                        <span className="block text-xs text-text-subtle">{relative(n.createdAt)}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          {isNewFaculty && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-surface p-4">
              <p className="text-sm text-text-muted">No quizzes or sessions yet.</p>
              <Link
                href="/faculty/quizzes/new"
                className="inline-flex h-8 items-center rounded-md bg-primary-700 px-3 text-sm font-medium text-white hover:bg-primary-800"
              >
                Create your first quiz
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
