'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, GraduationCap, Lock, Plus } from 'lucide-react';
import { ErrorState, SkeletonText, cn } from '@/components/ui';
import { useMyFaculty } from '@/lib/queries/useFaculty';
import { useFacultyAssignments } from '@/lib/queries/useFacultyAssignments';
import { useNavCounts } from '@/lib/queries/useNavCounts';
import { mapError } from '@/lib/error-mapping';
import type { FacultyAssignment } from '@/lib/queries/types';

const ROLE = { PRIMARY_INSTRUCTOR: 'Primary', CO_INSTRUCTOR: 'Co-faculty' } as const;

function RoleChip({ role }: { role: FacultyAssignment['role'] }) {
  return (
    <span className={cn('rounded px-2 py-0.5 text-xs font-medium', role === 'PRIMARY_INSTRUCTOR' ? 'bg-info-bg text-info-text' : 'bg-neutral-100 text-text-muted')}>
      {ROLE[role]}
    </span>
  );
}

const batchName = (a: FacultyAssignment) => (a.batchLabel ? `Batch ${a.batchLabel}` : 'Batch');
const subjectName = (a: FacultyAssignment) => a.subject?.name ?? 'Subject';

/**
 * FACULTY "My Assignments": the subjects and batches the admin assigned (read-only here), current term grouped by
 * subject with student counts and a "New quiz for this batch" shortcut, then ended assignments as history. Rows added
 * since the faculty last opened this page are marked "New" — the sidebar's unread count says how many.
 */
export default function FacultyAssignmentsPage() {
  const me = useMyFaculty();
  const query = useFacultyAssignments(me.data?.id, { all: true });
  const navCounts = useNavCounts();
  // The sidebar clears the "new" count as soon as this page opens, so keep the first number seen.
  const newCount = useRef<number | null>(null);
  if (newCount.current === null && navCounts.data) newCount.current = navCounts.data.assignments ?? 0;

  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const active = items.filter((a) => !a.endedAt);
  const ended = items.filter((a) => a.endedAt);
  const years = [...new Set(active.map((a) => a.academicYear))].sort().reverse();
  const [yearPick, setYear] = useState<string | null>(null);
  const [semester, setSemester] = useState('');
  const year = yearPick ?? years[0] ?? '';
  const semesters = [...new Set(active.filter((a) => !year || a.academicYear === year).map((a) => a.semester))].sort((a, b) => a - b);

  const newIds = new Set(
    [...active]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, newCount.current ?? 0)
      .map((a) => a.id),
  );

  const current = active.filter((a) => (!year || a.academicYear === year) && (!semester || String(a.semester) === semester));
  const groups = new Map<string, FacultyAssignment[]>();
  for (const a of current) groups.set(a.subjectId, [...(groups.get(a.subjectId) ?? []), a]);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
        <div>
          <Link href="/faculty/dashboard" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-800 hover:underline">
            <ArrowLeft size={12} aria-hidden="true" /> Dashboard
          </Link>
          <h1 className="mt-1 text-2xl font-semibold text-text">My Assignments</h1>
          <p className="mt-1 text-sm text-text-muted">Subjects and batches you teach. You can create quizzes for these.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-neutral-50 px-3 py-1.5 text-xs font-medium text-text-muted">
          <Lock size={12} aria-hidden="true" /> Set by admin · Read-only
        </span>
      </header>

      {me.isLoading || (me.data && query.isLoading) ? (
        <SkeletonText lines={6} />
      ) : me.isError ? (
        <ErrorState title="Not available" description="Couldn't resolve your faculty record — an administrator can tell you your current teaching assignments." />
      ) : query.isError ? (
        <ErrorState title="Couldn't load your assignments" description={mapError(query.error).description} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-surface px-6 py-12 text-center" data-testid="assignments-empty">
          <span className="rounded-full bg-neutral-100 p-3 text-text-muted" aria-hidden="true">
            <GraduationCap size={22} />
          </span>
          <p className="text-base font-semibold text-text">No subjects assigned yet — your admin assigns subjects and batches.</p>
          <p className="max-w-md text-sm text-text-muted">Once they do, they appear here with a quick way to create a quiz.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Academic year"
                value={year}
                onChange={(e) => {
                  setYear(e.target.value);
                  setSemester('');
                }}
                className="h-9 rounded-md border border-border bg-surface pl-3 pr-8 text-sm text-text"
              >
                {years.map((y, i) => (
                  <option key={y} value={y}>
                    Academic year: {y}
                    {i === 0 ? ' (Current)' : ''}
                  </option>
                ))}
              </select>
              <select aria-label="Semester" value={semester} onChange={(e) => setSemester(e.target.value)} className="h-9 rounded-md border border-border bg-surface pl-3 pr-8 text-sm text-text">
                <option value="">Semester: All</option>
                {semesters.map((s) => (
                  <option key={s} value={String(s)}>
                    Sem {s}
                  </option>
                ))}
              </select>
            </div>
            {newIds.size > 0 && (
              <span className="inline-flex items-center gap-2 rounded-md bg-info-bg px-3 py-1 text-xs font-medium text-info-text" data-testid="new-assignments">
                <span className="h-1.5 w-1.5 rounded-full bg-info-text" aria-hidden="true" />
                {newIds.size} new {newIds.size === 1 ? 'assignment' : 'assignments'} since your last visit
              </span>
            )}
          </div>

          <section aria-label="Current term" className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-lg font-semibold text-text">Current term{year ? ` · ${year}` : ''}</h2>
              <span className="text-xs text-text-muted">
                {groups.size} {groups.size === 1 ? 'subject' : 'subjects'} · {current.length} {current.length === 1 ? 'batch' : 'batches'}
              </span>
            </div>
            {groups.size === 0 ? (
              <p className="rounded-xl border border-dashed border-border bg-surface px-4 py-3 text-sm text-text-muted">No active assignments for this term.</p>
            ) : (
              [...groups.values()].map((rows) => {
                const first = rows[0];
                const sems = [...new Set(rows.map((r) => r.semester))];
                return (
                  <article key={first.subjectId} className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm" data-testid="assignment-subject">
                    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-neutral-50 px-5 py-3">
                      <h3 className="flex items-center gap-3 text-base font-semibold text-text">
                        {first.subject?.code && <span className="rounded bg-primary-900 px-2 py-0.5 font-mono text-sm text-white">{first.subject.code}</span>}
                        {subjectName(first)}
                      </h3>
                      <span className="text-xs text-text-muted">
                        Sem {sems.join(', ')} · {rows.length} {rows.length === 1 ? 'batch' : 'batches'}
                      </span>
                    </header>
                    <ul className="divide-y divide-border">
                      {rows.map((a) => (
                        <li key={a.id} className={cn('flex flex-wrap items-center gap-3 px-5 py-3', newIds.has(a.id) && 'bg-info-bg/40')} data-testid="assignment-row">
                          <span className="w-36 text-sm font-semibold text-text">{batchName(a)}</span>
                          <span className="w-24 font-mono text-xs text-text-muted">{a.studentCount ?? 0} students</span>
                          <RoleChip role={a.role} />
                          <span className="rounded bg-success-bg px-2 py-0.5 text-xs font-medium text-success-text">Active</span>
                          {newIds.has(a.id) && <span className="rounded bg-info-bg px-2 py-0.5 text-xs font-medium text-info-text">New since your last visit</span>}
                          <Link
                            href={`/faculty/quizzes/new?subject=${a.subjectId}&batch=${a.batchId}`}
                            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text hover:bg-neutral-50"
                          >
                            <Plus size={14} aria-hidden="true" /> New quiz for this batch
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </article>
                );
              })
            )}
          </section>

          {ended.length > 0 && (
            <section aria-label="History" className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
              <header className="flex items-baseline justify-between border-b border-border px-5 py-4">
                <h2 className="text-lg font-semibold text-text">History</h2>
                <span className="text-xs text-text-muted">Ended assignments</span>
              </header>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-[13px]">
                  <thead>
                    <tr className="border-b border-border bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                      <th className="px-5 py-2.5">Subject</th>
                      <th className="px-5 py-2.5">Batch</th>
                      <th className="px-5 py-2.5">Role</th>
                      <th className="px-5 py-2.5">Academic year</th>
                      <th className="px-5 py-2.5">Semester</th>
                      <th className="px-5 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ended.map((a) => (
                      <tr key={a.id} className="border-b border-border last:border-0" data-testid="assignment-history-row">
                        <td className="px-5 py-3">
                          <span className="font-mono text-text-muted">{a.subject?.code}</span> {subjectName(a)}
                        </td>
                        <td className="px-5 py-3">{batchName(a)}</td>
                        <td className="px-5 py-3">
                          <RoleChip role={a.role} />
                        </td>
                        <td className="px-5 py-3 font-mono">{a.academicYear}</td>
                        <td className="px-5 py-3">Sem {a.semester}</td>
                        <td className="px-5 py-3">
                          <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-text-muted">Ended</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
