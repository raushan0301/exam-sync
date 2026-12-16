'use client';

import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Badge, StatusBadge } from '@/components/ui';
import { DataTable, type DataTableColumn } from '@/components/data-table/DataTable';
import { Pager } from '@/components/admin/AdminBits';
import { useSessionAttendance } from '@/lib/queries/useSessionAttendance';
import type { AttendanceOverviewRow, ExamSessionDetail } from '@/lib/queries/types';
import { seatNameFromLabel } from '@/lib/seat-name';

export interface AttendanceOverviewPanelProps {
  session: ExamSessionDetail;
}

export const ATTENDANCE_PAGE_SIZE = 20;

/** Whether a row matches the search: roll number, name, seat or quiz (empty search matches everything). */
export function attendanceRowMatches(a: AttendanceOverviewRow, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const s = a.quizStudentAssignment.student;
  return (
    s.rollNumber.toLowerCase().includes(needle) ||
    s.name.toLowerCase().includes(needle) ||
    a.seat.seatLabel.toLowerCase() === needle ||
    seatNameFromLabel(a.seat.seatLabel).toLowerCase().includes(needle) ||
    a.quizStudentAssignment.quiz.title.toLowerCase().includes(needle)
  );
}

/**
 * ADMIN/monitoring view of `GET /exam-sessions/{id}/attendance`. Every row is loaded once; the search runs over ALL of
 * them (so a student is found whichever page they would be on) and the matches are shown 20 per page, by roll number.
 */
export function AttendanceOverviewPanel({ session }: AttendanceOverviewPanelProps) {
  const { data, isLoading, isError, refetch, isFetching } = useSessionAttendance(session.id, { all: true });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const all = useMemo(
    () =>
      [...(data?.items ?? [])].sort((a, b) =>
        a.quizStudentAssignment.student.rollNumber.localeCompare(b.quizStudentAssignment.student.rollNumber, undefined, { numeric: true }),
      ),
    [data],
  );
  const matches = useMemo(() => all.filter((a) => attendanceRowMatches(a, search)), [all, search]);
  const pageCount = Math.max(1, Math.ceil(matches.length / ATTENDANCE_PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = matches.slice((current - 1) * ATTENDANCE_PAGE_SIZE, current * ATTENDANCE_PAGE_SIZE);

  const present = all.filter((a) => a.status === 'PRESENT').length;
  const absent = all.filter((a) => a.status === 'ABSENT').length;

  const columns: DataTableColumn<AttendanceOverviewRow>[] = [
    {
      key: 'student',
      header: 'Student',
      render: (a) => `${a.quizStudentAssignment.student.rollNumber} — ${a.quizStudentAssignment.student.name}`,
    },
    { key: 'quiz', header: 'Quiz', render: (a) => a.quizStudentAssignment.quiz.title },
    { key: 'seat', header: 'Seat', render: (a) => seatNameFromLabel(a.seat.seatLabel) },
    { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
    { key: 'markedAt', header: 'Marked At', render: (a) => new Date(a.markedAt).toLocaleString() },
    { key: 'locked', header: 'Locked', render: (a) => (a.locked ? <Badge color="neutral">Locked</Badge> : '—') },
  ];

  const first = matches.length === 0 ? 0 : (current - 1) * ATTENDANCE_PAGE_SIZE + 1;
  const last = Math.min(current * ATTENDANCE_PAGE_SIZE, matches.length);

  return (
    <div className="flex flex-col gap-3">
      {all.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="relative min-w-0 flex-1 sm:max-w-sm">
            <span className="sr-only">Search attendance by roll number, name or seat</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search roll no., name or seat…"
              className="h-10 w-full rounded-md border border-border bg-surface pl-9 pr-3 text-sm text-text placeholder:text-text-subtle focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
            />
          </label>
          <p className="tabular-nums text-xs text-text-muted" data-testid="attendance-overview-counts">
            Present {present} · Absent {absent} · Total {all.length}
          </p>
        </div>
      )}
      <DataTable
        columns={columns}
        data={rows}
        getRowKey={(a) => a.id}
        isLoading={isLoading}
        isError={isError}
        onRetry={() => refetch()}
        retrying={isFetching}
        errorTitle="Couldn't load attendance"
        emptyTitle={search && all.length > 0 ? 'No student matches your search' : 'No attendance recorded yet'}
        emptyDescription={
          search && all.length > 0
            ? 'Try a different roll number, name or seat.'
            : 'Attendance marking will be available once the session starts and invigilators begin marking students in the room.'
        }
      />
      {matches.length > 0 && (
        <div className="rounded-lg border border-border bg-surface [&>div]:border-t-0" data-testid="attendance-overview-pager">
          <Pager
            page={current}
            hasPrev={current > 1}
            hasNext={current < pageCount}
            onPrev={() => setPage(current - 1)}
            onNext={() => setPage(current + 1)}
            summary={`Showing ${first}–${last} of ${matches.length}${search ? ' matches' : ''} · page ${current} of ${pageCount}`}
          />
        </div>
      )}
    </div>
  );
}
