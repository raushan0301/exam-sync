'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { History } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Select } from '@/components/ui/Select';
import { cn } from '@/components/ui/utils';
import { StudentPageHeader, studentContent } from '@/components/shell/StudentShell';
import { AttendanceChip, CodeChip, DateBlock } from '@/components/student/StudentBits';
import { useMyExamSchedule } from '@/lib/queries/useMyExamSchedule';
import { mapError } from '@/lib/error-mapping';
import { useNow } from '@/lib/useNow';
import { attendanceResult, detainReasonText, examHref, examKey, formatExamDate, monthLabel, splitSchedule, timeRange } from '@/lib/student-exams';
import type { StudentScheduleEntry } from '@/lib/queries/types';
import { seatNameFromLabel } from '@/lib/seat-name';

function groupByMonth(entries: StudentScheduleEntry[]) {
  const out: { label: string; items: StudentScheduleEntry[] }[] = [];
  for (const e of entries) {
    const label = monthLabel(e.sessionDate);
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(e);
    else out.push({ label, items: [e] });
  }
  return out;
}

function Summary({ entries }: { entries: StudentScheduleEntry[] }) {
  const present = entries.filter((e) => !e.detained && attendanceResult(e.attendanceStatus) === 'PRESENT').length;
  const absent = entries.filter((e) => !e.detained && attendanceResult(e.attendanceStatus) === 'ABSENT').length;
  const marked = present + absent;
  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
      data-testid="past-summary"
    >
      <p className="text-sm font-semibold text-text">
        {entries.length} exam{entries.length === 1 ? '' : 's'} · {present} present · {absent} absent
      </p>
      {marked > 0 && (
        <div
          className="flex h-2 w-full overflow-hidden rounded-full bg-neutral-100 sm:w-72"
          role="img"
          aria-label={`${present} present, ${absent} absent`}
        >
          <span className="bg-success-text" style={{ width: `${(present / marked) * 100}%` }} />
          <span className="bg-danger-text" style={{ width: `${(absent / marked) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

function PastCard({ entry }: { entry: StudentScheduleEntry }) {
  const where = entry.room && entry.seatLabel ? `${entry.room.roomNumber} · ${seatNameFromLabel(entry.seatLabel)}` : '—';
  return (
    <li>
      <Link
        href={examHref(entry)}
        className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3 hover:bg-neutral-50"
        data-testid="past-exam"
      >
        <DateBlock date={entry.sessionDate} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-text">
            <CodeChip code={entry.quiz.subjectCode} muted={!!entry.detained} />
            <span className="truncate">{entry.quiz.title}</span>
          </p>
          <p className="mt-1 tabular-nums text-xs text-text-muted">
            {timeRange(entry)} · {where}
          </p>
        </div>
        <span title={entry.detained ? (detainReasonText(entry) ?? undefined) : undefined}>
          <AttendanceChip status={entry.attendanceStatus} detained={!!entry.detained} />
        </span>
      </Link>
    </li>
  );
}

function PastTable({ groups }: { groups: { label: string; items: StudentScheduleEntry[] }[] }) {
  const th = 'px-4 py-2.5 text-left text-2xs font-semibold uppercase tracking-wide text-text-muted';
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-neutral-50">
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Subject</th>
            <th className={th}>Exam</th>
            <th className={th}>Room</th>
            <th className={th}>Seat</th>
            <th className={th}>Attendance</th>
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.label} className="divide-y divide-border">
            <tr className="bg-neutral-50">
              <th
                colSpan={6}
                scope="colgroup"
                className="border-y border-border px-4 py-1.5 text-left text-2xs font-semibold uppercase tracking-wide text-text-muted"
              >
                {g.label}
              </th>
            </tr>
            {g.items.map((e) => (
              <tr key={examKey(e)} className="hover:bg-neutral-50" data-testid="past-exam">
                <td className="px-4 py-3 tabular-nums text-xs text-text">
                  {formatExamDate(e.sessionDate, 'medium')}
                  <br />
                  <span className="text-text-muted">{timeRange(e)}</span>
                </td>
                <td className="px-4 py-3">
                  <CodeChip code={e.quiz.subjectCode} muted={!!e.detained} />
                </td>
                <td className="px-4 py-3 font-semibold text-text">
                  <Link href={examHref(e)} className="hover:underline">
                    {e.quiz.title}
                  </Link>
                </td>
                <td className="px-4 py-3 tabular-nums text-xs text-text">{e.room?.roomNumber ?? '—'}</td>
                <td className="whitespace-nowrap px-4 py-3 text-xs text-text">{seatNameFromLabel(e.seatLabel) ?? '—'}</td>
                <td className="px-4 py-3" title={e.detained ? (detainReasonText(e) ?? undefined) : undefined}>
                  <AttendanceChip status={e.attendanceStatus} detained={!!e.detained} />
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** Screen 28 — exams the student has already taken, by month, with Present/Absent. Data: GET /me/exam-schedule. */
export default function StudentPastExamsPage() {
  const now = useNow(60_000);
  const schedule = useMyExamSchedule();
  const [semester, setSemester] = useState<number | 'ALL'>('ALL');
  const [subject, setSubject] = useState('');

  const past = useMemo(() => splitSchedule(schedule.data ?? [], now).past, [schedule.data, now]);
  const semesters = useMemo(
    () => [...new Set(past.map((e) => e.quiz.semester).filter((s): s is number => typeof s === 'number'))].sort((a, b) => b - a),
    [past],
  );
  const subjects = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of past) seen.set(e.quiz.subjectCode, e.quiz.subjectName);
    return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [past]);
  const filtered = past.filter((e) => (semester === 'ALL' || e.quiz.semester === semester) && (!subject || e.quiz.subjectCode === subject));
  const groups = groupByMonth(filtered);

  return (
    <>
      <StudentPageHeader title="Past exams" subtitle="Exams you have taken" />
      <div className={cn(studentContent, 'flex flex-col gap-4')}>
        {schedule.isLoading ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-12 w-full" />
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
        ) : past.length === 0 ? (
          <div className="rounded-lg border border-border bg-surface" data-testid="past-empty">
            <EmptyState icon={<History size={28} />} title="No past exams yet." description="Exams appear here once they are over." />
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              {semesters.length > 1 ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Semester">
                  {(['ALL', ...semesters] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={semester === s}
                      onClick={() => setSemester(s)}
                      className={cn(
                        'min-h-[36px] rounded-full border px-4 text-sm font-medium',
                        semester === s
                          ? 'border-primary-900 bg-primary-900 text-white'
                          : 'border-border-strong bg-surface text-text hover:bg-neutral-50',
                      )}
                    >
                      {s === 'ALL' ? 'All' : `Sem ${s}`}
                    </button>
                  ))}
                </div>
              ) : (
                <span />
              )}
              <Select
                aria-label="Subject"
                containerClassName="sm:w-64"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                options={[{ value: '', label: 'All subjects' }, ...subjects.map(([code, name]) => ({ value: code, label: `${code} · ${name}` }))]}
              />
            </div>
            <Summary entries={filtered} />
            {filtered.length === 0 ? (
              <p className="rounded-lg border border-border bg-surface px-4 py-8 text-center text-sm text-text-muted">
                No past exams match these filters.
              </p>
            ) : (
              <>
                <div className="flex flex-col gap-5 md:hidden">
                  {groups.map((g) => (
                    <section key={g.label} aria-label={g.label}>
                      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{g.label}</h2>
                      <ul className="flex flex-col gap-2.5">
                        {g.items.map((e) => (
                          <PastCard key={examKey(e)} entry={e} />
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
                <div className="hidden md:block">
                  <PastTable groups={groups} />
                </div>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
