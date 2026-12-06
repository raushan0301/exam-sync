'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CalendarClock, CheckCircle2, ChevronDown, ClipboardList, Hourglass, Plus, Search as SearchIcon } from 'lucide-react';
import { Badge, Button, ErrorState, Pagination, SkeletonText, StatusBadge, cn } from '@/components/ui';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import { useExamSessionBoard } from '@/lib/queries/useExamSessionBoard';
import { formatTimeRange } from '@/lib/format-time';
import type { ExamSessionBoard, ExamSessionBoardRow, ExamSessionBoardTab, ExamSessionStatus } from '@/lib/queries/types';

type Role = 'ADMIN' | 'FACULTY';

const TABS: { value: ExamSessionBoardTab; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'today', label: 'Today' },
  { value: 'needs_action', label: 'Needs action' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

const LIFECYCLE: ExamSessionStatus[] = [
  'DRAFT',
  'ASSIGNING_STUDENTS',
  'ROOM_ALLOCATION',
  'SEATING_GENERATION',
  'READY_FOR_FINALIZATION',
  'FINALIZED',
  'NOTIFIED',
  'IN_PROGRESS',
  'COMPLETED',
];

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  ASSIGNING_STUDENTS: 'Assigning Students',
  ROOM_ALLOCATION: 'Room Allocation',
  SEATING_GENERATION: 'Seating Generation',
  READY_FOR_FINALIZATION: 'Ready for Finalization',
  FINALIZED: 'Finalized',
  NOTIFIED: 'Notified',
  IN_PROGRESS: 'In Progress',
};

const PAGE_SIZE = 20;

/** "2026-12-14" in India time, matching how session dates are stored (the wall-clock date faculty typed). */
function todayIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function formatClock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

interface RowStep {
  label: string;
  /** Where the link goes; none = plain muted text (someone else's move). */
  href?: string;
}

/** What should happen next for one session, from the viewer's side — the same rules as the detail page's next-step bar. */
export function rowNextStep(row: ExamSessionBoardRow, role: Role, base: string): RowStep {
  const detail = (section: string) => `${base}/${row.id}#section-${section}`;
  const isAdmin = role === 'ADMIN';
  const isToday = row.sessionDate.slice(0, 10) === todayIso();

  if (row.status === 'CANCELLED') return { label: '—' };
  if (row.status === 'COMPLETED') return { label: 'View summary', href: detail('overview') };
  if (row.pendingSuspension) {
    return isAdmin ? { label: 'Review suspension', href: '/admin/suspension-requests' } : { label: 'Suspension pending with admin' };
  }
  if (row.pendingRoomRequest) {
    return isAdmin ? { label: 'Review room request', href: '/admin/room-requests' } : { label: 'Waiting on admin for rooms' };
  }
  if (row.roomsRequested) {
    return isAdmin ? { label: 'Review rooms', href: detail('rooms') } : { label: 'Waiting on admin for rooms' };
  }
  switch (row.status) {
    case 'DRAFT':
    case 'ASSIGNING_STUDENTS':
    case 'ROOM_ALLOCATION':
      if (isAdmin) return { label: 'Waiting on faculty' };
      if (row.quizCount === 0) return { label: 'Attach quiz', href: detail('quizzes') };
      if (row.studentCount === 0) return { label: 'Add students', href: detail('roster') };
      return { label: 'Request rooms', href: detail('rooms') };
    case 'SEATING_GENERATION':
      if (isAdmin) return { label: 'Waiting on faculty' };
      if (row.seatedRooms < row.roomCount) return { label: 'Generate seating', href: detail('seating') };
      if (row.invigilatedRooms < row.roomCount) return { label: 'Assign invigilator', href: detail('invigilators') };
      return { label: 'Finalize seating', href: detail('seating') };
    case 'READY_FOR_FINALIZATION':
    case 'FINALIZED':
    case 'NOTIFIED':
      if (isToday) return isAdmin ? { label: 'Starts today', href: detail('overview') } : { label: 'Start exam', href: detail('overview') };
      return { label: `Ready · ${formatDate(row.sessionDate)}` };
    case 'IN_PROGRESS':
      return { label: isAdmin ? 'Watch attendance' : 'Mark attendance', href: detail('attendance') };
    default:
      return { label: '—' };
  }
}

function SummaryCard({
  label,
  icon,
  value,
  tag,
  tagTone,
  note,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  value: number | string;
  tag?: string;
  tagTone?: 'warning' | 'info' | 'success' | 'muted';
  note: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-border bg-surface p-5 text-left shadow-card transition-colors hover:border-primary-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
        <span className="text-text-muted" aria-hidden="true">
          {icon}
        </span>
      </div>
      <p className="mt-2 flex items-baseline gap-2">
        <span className="font-mono text-2xl font-semibold text-text">{value}</span>
        {tag && (
          <span
            className={cn(
              'text-xs font-medium',
              tagTone === 'warning' && 'text-warning-text',
              tagTone === 'info' && 'text-info-text',
              tagTone === 'success' && 'text-success-text',
              (!tagTone || tagTone === 'muted') && 'font-mono text-text-muted',
            )}
          >
            {tag}
          </span>
        )}
      </p>
      <p className="mt-1 text-xs text-text-muted">{note}</p>
    </button>
  );
}

function Lifecycle({ status, pendingSuspension }: { status: ExamSessionStatus; pendingSuspension: boolean }) {
  if (status === 'CANCELLED') return <span className="text-xs text-text-muted">Cancelled</span>;
  const index = LIFECYCLE.indexOf(status);
  const done = status === 'COMPLETED' ? LIFECYCLE.length : index + 1;
  return (
    <div>
      <div className="flex gap-1" aria-hidden="true">
        {LIFECYCLE.map((s, i) => (
          <span
            key={s}
            className={cn(
              'h-1.5 w-3 rounded-full',
              i < index || status === 'COMPLETED'
                ? 'bg-success-text'
                : i === index
                  ? pendingSuspension
                    ? 'bg-warning-text'
                    : 'bg-primary-800'
                  : 'bg-neutral-200',
            )}
          />
        ))}
      </div>
      <p className="mt-1 font-mono text-xs text-text-muted">
        {done}/{LIFECYCLE.length}
        <span className="sr-only"> lifecycle steps</span>
      </p>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="relative">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 appearance-none rounded-md border border-border bg-surface py-1.5 pl-3 pr-8 text-sm text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
    </div>
  );
}

export interface SessionsBoardProps {
  role: Role;
  /** Detail page base path, e.g. "/faculty/exam-sessions". */
  basePath: string;
}

/**
 * The Exam Sessions list (design 02): summary cards, tabs (Upcoming / Today / Needs action / Completed / Cancelled),
 * search and filters, and one row per session showing subjects, rooms, students, status, a 9-step lifecycle bar and
 * the next step. Faculty see their own sessions and can create one; admin sees every session read-only, with what is
 * waiting on their approval flagged. The tab lives in the URL so Back returns to it.
 */
export function SessionsBoard({ role, basePath }: SessionsBoardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isAdmin = role === 'ADMIN';

  const tabParam = searchParams?.get('tab') as ExamSessionBoardTab | null;
  const tab: ExamSessionBoardTab = TABS.some((t) => t.value === tabParam) ? (tabParam as ExamSessionBoardTab) : 'upcoming';

  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [status, setStatus] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [range, setRange] = useState<'' | 'week' | 'month'>('');
  const pager = useCursorPager();

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(timer);
  }, [q]);
  // Any filter change starts again from the first page.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => pager.reset(), [tab, debouncedQ, status, subjectId, range]);

  const board = useExamSessionBoard({
    tab,
    q: debouncedQ,
    status,
    subjectId,
    range: range || undefined,
    cursor: pager.cursor,
    limit: PAGE_SIZE,
  });

  function selectTab(next: ExamSessionBoardTab) {
    const params = new URLSearchParams(searchParams?.toString());
    if (next === 'upcoming') params.delete('tab');
    else params.set('tab', next);
    setStatus('');
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : (pathname ?? ''), { scroll: false });
  }

  const data: ExamSessionBoard | undefined = board.data;
  const summary = data?.summary;
  const items = data?.items ?? [];
  const filtersActive = !!(debouncedQ || status || subjectId || range);
  const terminalTab = tab === 'completed' || tab === 'cancelled';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-text sm:text-3xl">Exam Sessions</h1>
          <p className="mt-1 text-sm text-text-muted">
            {isAdmin
              ? 'Every exam session across all faculty. Faculty run them; you approve rooms and suspensions.'
              : 'Plan, seat and run your exams.'}
          </p>
        </div>
        {!isAdmin && (
          <Button onClick={() => router.push(`${basePath}/new`)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New exam session
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4" aria-label="Summary">
        <SummaryCard
          label="Today"
          icon={<CalendarClock size={18} />}
          value={summary ? summary.today : '—'}
          tag={summary?.todayNextStart ? `Next: ${formatClock(summary.todayNextStart)}` : undefined}
          note={summary ? (summary.today === 0 ? 'No exams today' : `${summary.todayInProgress} in progress`) : 'Loading…'}
          onClick={() => selectTab('today')}
        />
        {isAdmin ? (
          <SummaryCard
            label="Pending your approval"
            icon={<ClipboardList size={18} />}
            value={summary ? summary.needsAction : '—'}
            tag={summary && summary.needsAction > 0 ? 'Waiting on you' : undefined}
            tagTone="warning"
            note="Room requests & suspensions"
            onClick={() => selectTab('needs_action')}
          />
        ) : (
          <SummaryCard
            label="Needs action"
            icon={<ClipboardList size={18} />}
            value={summary ? summary.needsAction : '—'}
            tag={summary && summary.needsAction > 0 ? 'Waiting on you' : undefined}
            tagTone="warning"
            note="Rooms, seating, or attendance"
            onClick={() => selectTab('needs_action')}
          />
        )}
        {isAdmin ? (
          <SummaryCard
            label="Active sessions"
            icon={<Hourglass size={18} />}
            value={summary ? summary.active : '—'}
            tag="Not yet completed"
            tagTone="info"
            note="Being planned or running"
            onClick={() => selectTab('upcoming')}
          />
        ) : (
          <SummaryCard
            label="Waiting on admin"
            icon={<Hourglass size={18} />}
            value={summary ? summary.waitingOnAdmin : '—'}
            tag={summary && summary.waitingOnAdmin > 0 ? 'In review' : undefined}
            tagTone="info"
            note="Room requests & suspensions"
            onClick={() => selectTab('upcoming')}
          />
        )}
        <SummaryCard
          label="Completed this month"
          icon={<CheckCircle2 size={18} />}
          value={summary ? summary.completedThisMonth : '—'}
          tag={summary && summary.completedThisMonth > 0 ? 'Records locked' : undefined}
          tagTone="success"
          note="Attendance & incident logs filed"
          onClick={() => selectTab('completed')}
        />
      </div>

      <section className="rounded-lg border border-border bg-surface shadow-card">
        <div className="border-b border-border px-4 pt-2">
          <div role="tablist" aria-label="Session views" className="-mb-px flex gap-1 overflow-x-auto">
            {TABS.map((t) => (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={tab === t.value}
                onClick={() => selectTab(t.value)}
                className={cn(
                  'whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition-colors',
                  tab === t.value ? 'border-primary-700 text-text' : 'border-transparent text-text-muted hover:text-text',
                )}
              >
                {t.label}
                {t.value === 'needs_action' && summary && summary.needsAction > 0 && (
                  <span className="ml-1.5 rounded-full bg-warning-bg px-1.5 py-0.5 font-mono text-[11px] text-warning-text">
                    {summary.needsAction}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-neutral-50/60 px-4 py-3">
          <div className="relative">
            <SearchIcon size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search sessions or subjects"
              placeholder="Search sessions or subjects…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="h-9 w-60 rounded-md border border-border bg-surface pl-8 pr-3 text-sm text-text placeholder:text-text-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
            />
          </div>
          <FilterSelect
            label="Date range"
            value={range}
            onChange={(v) => setRange(v as '' | 'week' | 'month')}
            options={[
              { value: '', label: 'All dates' },
              { value: 'week', label: 'Next 7 days' },
              { value: 'month', label: 'This month' },
            ]}
          />
          {!terminalTab && (
            <FilterSelect
              label="Status"
              value={status}
              onChange={setStatus}
              options={[{ value: '', label: 'All statuses' }, ...Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))]}
            />
          )}
          <FilterSelect
            label="Subject"
            value={subjectId}
            onChange={setSubjectId}
            options={[{ value: '', label: 'All subjects' }, ...(data?.subjects ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))]}
          />
          {filtersActive && (
            <button
              type="button"
              onClick={() => {
                setQ('');
                setStatus('');
                setSubjectId('');
                setRange('');
              }}
              className="text-sm font-medium text-primary-700 hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>

        {board.isLoading ? (
          <div className="p-5">
            <SkeletonText lines={6} />
          </div>
        ) : board.isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load exam sessions" onRetry={() => board.refetch()} retrying={board.isFetching} />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-14 text-center">
            <p className="text-base font-medium text-text">
              {filtersActive
                ? 'No sessions match these filters'
                : tab === 'upcoming'
                  ? 'No exam sessions yet'
                  : `Nothing under “${TABS.find((t) => t.value === tab)?.label}”`}
            </p>
            <p className="max-w-sm text-sm text-text-muted">
              {filtersActive
                ? 'Try a different search or clear the filters.'
                : tab === 'needs_action'
                  ? isAdmin
                    ? 'No room requests or suspensions are waiting for you.'
                    : 'You are all caught up.'
                  : tab === 'upcoming' && !isAdmin
                    ? 'Create one, then attach one of your approved quizzes to it.'
                    : 'Sessions will show up here.'}
            </p>
            {tab === 'upcoming' && !filtersActive && !isAdmin && (
              <Button className="mt-3" onClick={() => router.push(`${basePath}/new`)}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Create your first exam session
              </Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr className="border-b border-border bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                  <th scope="col" className="px-4 py-3">
                    Session &amp; subjects
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Date &amp; time
                  </th>
                  {isAdmin && (
                    <th scope="col" className="px-4 py-3">
                      Faculty
                    </th>
                  )}
                  <th scope="col" className="px-4 py-3">
                    Rooms
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Students
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Lifecycle
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Next step
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => {
                  const step = rowNextStep(row, role, basePath);
                  const day = row.sessionDate.slice(0, 10);
                  const today = todayIso();
                  const overdue = day < today && !['IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(row.status);
                  const awaitingAdmin = row.roomsRequested || row.pendingRoomRequest || row.pendingSuspension;
                  return (
                    <tr key={row.id} className="border-b border-border last:border-b-0 hover:bg-neutral-50">
                      <td className="px-4 py-3.5 align-top">
                        <Link href={`${basePath}/${row.id}`} className="font-semibold text-primary-800 hover:underline">
                          {row.name}
                        </Link>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {row.subjects.length === 0 ? (
                            <span className="text-xs text-text-subtle">No quiz attached</span>
                          ) : (
                            row.subjects.map((s) => (
                              <span key={s.id} title={s.code} className="rounded-sm bg-neutral-100 px-1.5 py-0.5 text-xs font-medium text-text-muted">
                                {s.name}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 align-top font-mono text-xs text-text">
                        <div className={cn(overdue && 'text-warning-text')}>
                          {day === today ? 'Today' : formatDate(row.sessionDate)}
                          {overdue && <span className="ml-1 font-sans font-medium">· overdue</span>}
                        </div>
                        <div className="mt-0.5 text-text-muted">{formatTimeRange(row.startTime, row.endTime)}</div>
                      </td>
                      {isAdmin && <td className="px-4 py-3.5 align-top text-text-muted">{row.ownerName ?? '—'}</td>}
                      <td className="whitespace-nowrap px-4 py-3.5 align-top font-mono text-xs text-text">
                        {row.roomCount === 0 ? <span className="text-text-subtle">—</span> : `${row.roomCount} room${row.roomCount === 1 ? '' : 's'}`}
                      </td>
                      <td className="px-4 py-3.5 align-top font-mono text-xs text-text">{row.studentCount}</td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="flex flex-col items-start gap-1 whitespace-nowrap">
                          <StatusBadge status={row.status} />
                          {row.pendingSuspension && <Badge color="danger">Suspension pending</Badge>}
                          {isAdmin && awaitingAdmin && !row.pendingSuspension && <Badge color="warning">Pending your approval</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <Lifecycle status={row.status} pendingSuspension={row.pendingSuspension} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 align-top">
                        {step.href ? (
                          <Link href={step.href} className="font-semibold text-primary-800 hover:underline">
                            {step.label}
                          </Link>
                        ) : (
                          <span className="text-text-muted">{step.label}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {(pager.hasPrev || !!data?.next_cursor) && (
        <Pagination hasNext={!!data?.next_cursor} hasPrev={pager.hasPrev} onNext={() => pager.goNext(data?.next_cursor)} onPrev={pager.goPrev} />
      )}
    </div>
  );
}
