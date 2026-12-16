'use client';

import Link from 'next/link';
import { AlertTriangle, CalendarX2, CheckCircle2, CircleDot, ClipboardCheck, Download, DoorOpen } from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { cn } from '@/components/ui/utils';
import { Box, CodeChip, StatusChip, hhmm, td, th, timeAgo } from '@/components/admin/AdminBits';
import { useAdminDashboardSummary } from '@/lib/queries/useAdminDashboardSummary';
import { useExamSessionBoard } from '@/lib/queries/useExamSessionBoard';
import { useExamSessionLive } from '@/lib/queries/useExamSessionLive';
import { useRoomsAvailability } from '@/lib/queries/useRoomsAvailability';
import { mapError } from '@/lib/error-mapping';
import { examToday } from '@/lib/student-exams';
import { EXAM_UTC_OFFSET_MINUTES } from '@/lib/exam-clock';
import { useNow } from '@/lib/useNow';
import type { ExamSessionBoardRow, IncidentSeverity } from '@/lib/queries/types';
import { PageHeader } from '@/components/ui/PageHeader';

const SEVERITIES: { key: IncidentSeverity; label: string; bar: string }[] = [
  { key: 'CRITICAL', label: 'Critical', bar: 'bg-danger-text' },
  { key: 'HIGH', label: 'High', bar: 'bg-warning-text' },
  { key: 'MEDIUM', label: 'Medium', bar: 'bg-info-text' },
  { key: 'LOW', label: 'Low', bar: 'bg-neutral-500' },
];

/** Wall-clock hour in exam time (IST), for the greeting. */
function greeting(now: number): string {
  const h = new Date(now + EXAM_UTC_OFFSET_MINUTES * 60_000).getUTCHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function todayLabel(now: number): string {
  return new Date(`${examToday(now)}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Monday–Sunday of the exam-time week containing today, as YYYY-MM-DD. */
function weekDays(now: number): string[] {
  const today = new Date(`${examToday(now)}T00:00:00Z`);
  const monday = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000);
  return Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 86_400_000).toISOString().slice(0, 10));
}

function Kpi({
  value,
  label,
  sub,
  subTone,
  href,
  loading,
  testId,
  failed,
  onRetry,
}: {
  value: number;
  label: string;
  sub: string;
  subTone?: 'danger';
  href: string;
  loading: boolean;
  testId: string;
  /** The count could not be loaded — show that, never a misleading 0. */
  failed?: boolean;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col bg-surface p-4 sm:p-5" data-testid={testId}>
      {loading ? (
        <Skeleton className="h-9 w-12" />
      ) : failed ? (
        <span className="flex items-center gap-2 text-sm text-danger-text" role="alert">
          Couldn&apos;t load
          {onRetry && (
            <button type="button" onClick={onRetry} className="font-semibold underline">
              Retry
            </button>
          )}
        </span>
      ) : (
        <span className="text-3xl font-semibold leading-none text-text" data-testid={`${testId}-value`}>
          {value}
        </span>
      )}
      <span className="mt-3 text-sm font-medium text-text">{label}</span>
      <span className={cn('mt-0.5 text-xs', subTone === 'danger' ? 'font-medium text-danger-text' : 'text-text-muted')}>{sub}</span>
      <Link href={href} className="mt-4 text-sm font-semibold text-primary-800 hover:underline">
        Review
      </Link>
    </div>
  );
}

function SessionProgress({ row }: { row: ExamSessionBoardRow }) {
  const live = useExamSessionLive(row.id, { enabled: row.status === 'IN_PROGRESS', poll: true });
  if (row.status !== 'IN_PROGRESS' || !live.data) return null;
  const { present, seated } = live.data.totals;
  const total = seated || row.studentCount;
  const pct = total ? Math.round((present / total) * 100) : 0;
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <span className="h-1.5 w-28 overflow-hidden rounded-full bg-neutral-200">
        <span className="block h-full rounded-full bg-success-text" style={{ width: `${pct}%` }} />
      </span>
      <span className="tabular-nums text-xs text-text-muted">
        {present} / {total} present
      </span>
    </div>
  );
}

function sessionChip(status: string) {
  if (status === 'IN_PROGRESS') return <StatusChip status="IN_PROGRESS" />;
  if (status === 'COMPLETED') return <StatusChip status="COMPLETED" />;
  if (status === 'CANCELLED') return <StatusChip status="DISMISSED" label="Cancelled" />;
  if (status === 'FINALIZED' || status === 'NOTIFIED') return <StatusChip status="APPROVED" label="Ready" />;
  return <StatusChip status="PENDING" label="Setting up" />;
}

function TodaysExams() {
  const board = useExamSessionBoard({ tab: 'today', limit: 50 });
  const rows = board.data?.items ?? [];
  return (
    <Box className="overflow-hidden" testId="todays-exams">
      <div className="flex items-center justify-between px-5 py-4">
        <h2 className="text-lg font-semibold text-text">Today&apos;s exams</h2>
        <Link href="/admin/exam-sessions" className="text-sm font-semibold text-primary-800 hover:underline">
          All sessions
        </Link>
      </div>
      {board.isLoading ? (
        <div className="flex flex-col gap-2 px-5 pb-5">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : board.isError ? (
        <div className="px-5 pb-5">
          <ErrorState description={mapError(board.error).description} onRetry={() => board.refetch()} retrying={board.isFetching} />
        </div>
      ) : rows.length === 0 ? (
        <p className="flex items-center justify-center gap-2 border-t border-border px-5 py-8 text-sm text-text-muted">
          <CalendarX2 size={16} aria-hidden="true" /> No exams today
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead className="border-y border-border bg-neutral-50">
              <tr>
                <th className={th}>Time</th>
                <th className={th}>Session</th>
                <th className={th}>Subjects</th>
                <th className={th}>Rooms</th>
                <th className={th}>Students</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-neutral-50">
                  <td className={cn(td, 'whitespace-nowrap tabular-nums text-xs')}>
                    {hhmm(r.startTime)} – {hhmm(r.endTime)}
                  </td>
                  <td className={td}>
                    <Link href={`/admin/exam-sessions/${r.id}`} className="font-semibold text-text hover:underline">
                      {r.name}
                    </Link>
                    <SessionProgress row={r} />
                  </td>
                  <td className={td}>
                    <span className="flex flex-wrap gap-1">
                      {r.subjects.map((s) => (
                        <CodeChip key={s.id} code={s.code} />
                      ))}
                    </span>
                  </td>
                  <td className={cn(td, 'tabular-nums')}>{r.roomCount}</td>
                  <td className={cn(td, 'tabular-nums')}>{r.studentCount}</td>
                  <td className={td}>{sessionChip(r.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Box>
  );
}

interface AttentionItem {
  key: string;
  at: string;
  icon: typeof AlertTriangle;
  tone: 'danger' | 'info' | 'warning';
  title: string;
  sub: string;
  action: string;
  primary: boolean;
  href: string;
}

const ICON_TONE = {
  danger: 'bg-danger-bg text-danger-text',
  info: 'bg-info-bg text-info-text',
  warning: 'bg-warning-bg text-warning-text',
};

function NeedsAttention({ items, loading, now }: { items: AttentionItem[]; loading: boolean; now: number }) {
  return (
    <Box className="flex flex-col" testId="needs-attention">
      <div className="flex items-center justify-between px-5 pb-2 pt-5">
        <h2 className="text-lg font-semibold text-text">Needs your attention</h2>
        <span className="text-xs text-text-muted">Newest first</span>
      </div>
      {loading ? (
        <div className="flex flex-col gap-2 p-5">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : items.length === 0 ? (
        <p className="flex items-center justify-center gap-2 px-5 py-8 text-sm text-text-muted">
          <CheckCircle2 size={16} aria-hidden="true" /> Nothing waiting for you
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((it) => (
            <li key={it.key} className="flex items-center gap-3 px-5 py-3">
              <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', ICON_TONE[it.tone])}>
                <it.icon size={15} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-text">{it.title}</span>
                <span className="block truncate text-xs text-text-muted">
                  {it.sub} · {timeAgo(it.at, now)}
                </span>
              </span>
              <Link
                href={it.href}
                className={cn(
                  'shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold',
                  it.tone === 'danger' && it.primary
                    ? 'bg-danger-text text-white hover:opacity-90'
                    : it.primary
                      ? 'bg-primary-900 text-white hover:bg-primary-800'
                      : 'border border-border-strong bg-surface text-text hover:bg-neutral-50',
                )}
              >
                {it.action}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function ThisWeek({ now, counts, loading }: { now: number; counts: Record<string, number>; loading: boolean }) {
  const days = weekDays(now);
  const today = examToday(now);
  const range = `${new Date(`${days[0]}T00:00:00Z`).getUTCDate().toString().padStart(2, '0')}–${new Date(`${days[6]}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })}`;
  return (
    <Box className="p-5" testId="this-week">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-text">This week</h2>
        <span className="tabular-nums text-xs text-text-muted">{range}</span>
      </div>
      {loading ? (
        <Skeleton className="mt-6 h-14 w-full" />
      ) : (
        <ol className="mt-6 grid grid-cols-7 gap-1.5">
          {days.map((d) => {
            const isToday = d === today;
            const n = counts[d] ?? 0;
            return (
              <li
                key={d}
                className={cn('flex flex-col items-center rounded-md py-2', isToday ? 'bg-primary-900 text-white' : 'bg-neutral-100 text-text')}
                aria-label={`${new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}: ${n} exam${n === 1 ? '' : 's'}`}
              >
                <span className={cn('text-2xs', isToday ? 'text-white/80' : 'text-text-muted')}>
                  {new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })}
                </span>
                <span className="mt-0.5 tabular-nums text-base font-semibold">{n}</span>
              </li>
            );
          })}
        </ol>
      )}
    </Box>
  );
}

function SeverityBars({ counts, loading }: { counts: Record<string, number>; loading: boolean }) {
  const max = Math.max(1, ...Object.values(counts));
  return (
    <Box className="p-5" testId="incidents-by-severity">
      <h2 className="text-lg font-semibold text-text">Open incidents by severity</h2>
      {loading ? (
        <Skeleton className="mt-4 h-20 w-full" />
      ) : (
        <ul className="mt-4 flex flex-col gap-2.5">
          {SEVERITIES.map((s) => (
            <li key={s.key} className="grid grid-cols-[4.5rem_1fr_1.5rem] items-center gap-3 text-xs">
              <span className="text-text-muted">{s.label}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-neutral-100">
                <span className={cn('block h-full rounded-full', s.bar)} style={{ width: `${((counts[s.key] ?? 0) / max) * 100}%` }} />
              </span>
              <span className="text-right tabular-nums text-text">{counts[s.key] ?? 0}</span>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function RoomsToday({ now }: { now: number }) {
  const today = examToday(now);
  const availability = useRoomsAvailability({ date: today });
  const entries = (availability.data ?? []).filter((e) => e.room.status === 'ACTIVE');
  const inUse = (e: (typeof entries)[number]) => e.bookedRanges.some((b) => b.source === 'EXAM_SESSION');
  const byBuilding = new Map<string, { used: number; total: number }>();
  for (const e of entries) {
    const b = byBuilding.get(e.room.building) ?? { used: 0, total: 0 };
    b.total += 1;
    if (inUse(e)) b.used += 1;
    byBuilding.set(e.room.building, b);
  }
  const used = entries.filter(inUse).length;
  const buildings = [...byBuilding.entries()].sort((a, b) => b[1].used - a[1].used || a[0].localeCompare(b[0])).slice(0, 4);
  return (
    <Box className="p-5" testId="rooms-today">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-text">Rooms in use today</h2>
        {!availability.isLoading && (
          <span className="tabular-nums text-lg font-semibold text-text">
            {used} / {entries.length}
          </span>
        )}
      </div>
      {availability.isLoading ? (
        <Skeleton className="mt-4 h-20 w-full" />
      ) : (
        <>
          <span className="mt-4 block h-1.5 overflow-hidden rounded-full bg-neutral-100">
            <span className="block h-full rounded-full bg-primary-900" style={{ width: `${entries.length ? (used / entries.length) * 100 : 0}%` }} />
          </span>
          <ul className="mt-4 flex flex-col gap-1.5 text-xs">
            {buildings.map(([name, b]) => (
              <li key={name} className="flex justify-between gap-3">
                <span className="truncate text-text-muted">{name}</span>
                <span className="tabular-nums text-text">
                  {b.used} / {b.total}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Box>
  );
}

/**
 * Screen 31 — the exam cell's dashboard: the four work queues, today's exams, the newest things waiting on the admin,
 * this week's load, open incidents by severity and today's room use.
 */
export default function AdminDashboardPage() {
  const now = useNow(60_000);
  const week = weekDays(now);
  const summary = useAdminDashboardSummary(week[0], week[6]);
  const sum = summary.data;
  const loading = summary.isLoading;
  const kpi = { loading, failed: summary.isError, onRetry: () => summary.refetch() };
  const severityCounts = sum?.incidents.bySeverity ?? {};
  const critical = severityCounts.CRITICAL ?? 0;
  const openIncidents = sum?.incidents.open ?? 0;
  const attention: AttentionItem[] = (sum?.attention ?? []).map((a) => {
    switch (a.kind) {
      case 'incident':
        return {
          key: `i${a.id}`,
          at: a.at,
          icon: AlertTriangle,
          tone: 'danger' as const,
          title: `${a.severity === 'CRITICAL' ? 'Critical' : 'High'} incident${a.roomNumber ? ` in ${a.roomNumber}` : ''}`,
          sub: a.examSessionName ?? '',
          action: 'Triage',
          primary: true,
          href: `/admin/incidents?open=${a.id}`,
        };
      case 'roomRequest':
        return {
          key: `r${a.id}`,
          at: a.at,
          icon: DoorOpen,
          tone: 'info' as const,
          title: `Extra room requested for ${a.examSessionName}`,
          sub: a.facultyName ?? '',
          action: 'Review',
          primary: false,
          href: `/admin/room-requests?open=${a.id}`,
        };
      case 'suspension':
        return {
          key: `s${a.id}`,
          at: a.at,
          icon: CircleDot,
          tone: 'warning' as const,
          title: `Suspension requested for ${a.examSessionName}`,
          sub: a.facultyName ?? '',
          action: 'Review',
          primary: false,
          href: `/admin/suspension-requests?open=${a.id}`,
        };
      default:
        return {
          key: `q${a.id}`,
          at: a.at,
          icon: ClipboardCheck,
          tone: 'warning' as const,
          title: `Quiz submitted${a.facultyName ? ` by ${a.facultyName}` : ''}`,
          sub: `${a.subjectCode ? `${a.subjectCode} · ` : ''}${a.title ?? ''}`,
          action: 'Review',
          primary: true,
          href: `/admin/quizzes/approval-queue?open=${a.id}`,
        };
    }
  });

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6">
      <PageHeader
        eyebrow="Dashboard"
        title={`${greeting(now)}, Exam cell`}
        subtitle={todayLabel(now)}
        actions={
          <Link
            href="/admin/reports"
            className="inline-flex h-9 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-text hover:bg-neutral-50"
          >
            <Download size={15} aria-hidden="true" /> Download reports
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border shadow-sm xl:grid-cols-4">
        <Kpi
          testId="kpi-approvals"
          value={sum?.approvals.waiting ?? 0}
          label="Quizzes waiting for approval"
          sub={sum?.approvals.oldestAt ? `Oldest ${timeAgo(sum.approvals.oldestAt, now).replace(' ago', '')}` : 'Nothing waiting'}
          href="/admin/quizzes/approval-queue"
          {...kpi}
        />
        <Kpi
          testId="kpi-room-requests"
          value={sum?.roomRequests.pending ?? 0}
          label="Room requests"
          sub={sum?.roomRequests.pending ? 'Extra capacity needed' : 'Nothing waiting'}
          href="/admin/room-requests"
          {...kpi}
        />
        <Kpi
          testId="kpi-suspensions"
          value={sum?.suspensions.pending ?? 0}
          label="Suspension requests"
          sub={sum?.suspensions.newestAt ? `Newest ${timeAgo(sum.suspensions.newestAt, now)}` : 'Nothing waiting'}
          href="/admin/suspension-requests"
          {...kpi}
        />
        <Kpi
          testId="kpi-incidents"
          value={openIncidents}
          label="Open incidents"
          sub={critical ? `${critical} critical` : openIncidents ? 'None critical' : 'All quiet'}
          subTone={critical ? 'danger' : undefined}
          href="/admin/incidents"
          {...kpi}
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <TodaysExams />
        <NeedsAttention items={attention} loading={loading} now={now} />
      </div>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        <ThisWeek now={now} counts={sum?.week ?? {}} loading={loading} />
        <SeverityBars counts={severityCounts} loading={loading} />
        <RoomsToday now={now} />
      </div>
    </div>
  );
}
