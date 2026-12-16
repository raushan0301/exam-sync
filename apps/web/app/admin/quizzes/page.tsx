'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Download, SearchX } from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { cn } from '@/components/ui/utils';
import {
  AdminPageHeader,
  Box,
  CodeChip,
  FilterSelect,
  Pager,
  SearchField,
  StatusChip,
  UnderlineTabs,
  downloadCsv,
  hhmm,
  outlineBtn,
  shortDate,
  td,
  th,
  timeAgo,
  useDebouncedValue,
  type UnderlineTab,
} from '@/components/admin/AdminBits';
import { EXAM_TYPES } from '@/components/quiz/QuizForm';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import { useQuizStatusCounts, useQuizzes } from '@/lib/queries/useQuizzes';
import { useDepartments } from '@/lib/queries/useDepartments';
import { useSubjects } from '@/lib/queries/useSubjects';
import { useFaculty } from '@/lib/queries/useFaculty';
import { fetchAllPages } from '@/lib/queries/fetch-list';
import { mapError } from '@/lib/error-mapping';
import { useNow } from '@/lib/useNow';
import type { Quiz, QuizStatus } from '@/lib/queries/types';

type Tab = '' | QuizStatus;

const typeLabel = (t: string | null) => (t ? (EXAM_TYPES.find((x) => x.value === t)?.label ?? t) : '—');
const when = (q: Quiz) => (q.preferredDate ? `${shortDate(q.preferredDate)} · ${hhmm(q.preferredTime)}` : null);

/**
 * Screen 33 — every quiz across departments: status tabs with live counts, search and department / subject / faculty
 * filters (all server-side), cursor pages, and CSV export of the filtered set.
 */
export default function AdminQuizzesPage() {
  const router = useRouter();
  const now = useNow(60_000);
  const pager = useCursorPager();
  const [tab, setTab] = useState<Tab>('');
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [exporting, setExporting] = useState(false);
  const q = useDebouncedValue(search, 300);

  const counts = useQuizStatusCounts();
  const filters = { status: tab || undefined, search: q || undefined, departmentId: departmentId || undefined, subjectId: subjectId || undefined, facultyId: facultyId || undefined };
  const { data, isLoading, isError, error, refetch, isFetching } = useQuizzes({ ...filters, cursor: pager.cursor, limit: 25 });
  const departments = useDepartments({ all: true });
  const subjects = useSubjects({ all: true, departmentId: departmentId || undefined });
  const faculty = useFaculty({ all: true, departmentId: departmentId || undefined });

  const items = data?.items ?? [];
  const filtered = !!(q || departmentId || subjectId || facultyId);
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    pager.reset();
  };

  const c = counts.data;
  const tabs: UnderlineTab<Tab>[] = [
    { value: '', label: 'All', count: c?.ALL, tone: 'info' },
    { value: 'DRAFT', label: 'Draft', count: c?.DRAFT },
    { value: 'SUBMITTED', label: 'Submitted', count: c?.SUBMITTED, tone: 'warning' },
    { value: 'APPROVED', label: 'Approved', count: c?.APPROVED, tone: 'success' },
    { value: 'REJECTED', label: 'Rejected', count: c?.REJECTED, tone: 'danger' },
    { value: 'SUSPENDED', label: 'Suspended', count: c?.SUSPENDED },
  ];

  async function exportCsv() {
    setExporting(true);
    try {
      const all = await fetchAllPages<Quiz>('/quizzes', {
        status: filters.status,
        search: filters.search,
        department_id: filters.departmentId,
        subject_id: filters.subjectId,
        faculty_id: filters.facultyId,
      });
      downloadCsv(
        'quizzes.csv',
        ['Subject', 'Quiz', 'Faculty', 'Batches', 'Type', 'Exam date', 'Time', 'Students', 'Status', 'Exam session', 'Updated'],
        all.items.map((x) => [
          x.subject?.code,
          x.title,
          x.facultyName,
          (x.batchLabels ?? []).join(' '),
          typeLabel(x.quizType),
          x.preferredDate?.slice(0, 10),
          x.preferredTime ? hhmm(x.preferredTime) : '',
          x.studentCount,
          x.status,
          x.examSession?.name,
          x.updatedAt,
        ]),
      );
    } finally {
      setExporting(false);
    }
  }

  function clearFilters() {
    setSearch('');
    setDepartmentId('');
    setSubjectId('');
    setFacultyId('');
    pager.reset();
  }

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      <AdminPageHeader
        eyebrow="Quizzes"
        title="All quizzes"
        subtitle="All faculty quizzes across departments"
        actions={
          <button type="button" className={outlineBtn} onClick={exportCsv} disabled={exporting}>
            <Download size={15} aria-hidden="true" /> {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        }
      />

      <UnderlineTabs label="Quiz status" tabs={tabs} value={tab} onChange={reset(setTab)} />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
        <SearchField value={search} onChange={reset(setSearch)} label="Search quizzes" placeholder="Search title, subject, or faculty…" />
        <FilterSelect
          label="Department"
          value={departmentId}
          onChange={(v) => {
            setDepartmentId(v);
            setSubjectId('');
            setFacultyId('');
            pager.reset();
          }}
          options={[{ value: '', label: 'All departments' }, ...(departments.data?.items ?? []).map((d) => ({ value: d.id, label: `${d.code} — ${d.name}` }))]}
        />
        <FilterSelect
          label="Subject"
          value={subjectId}
          onChange={reset(setSubjectId)}
          options={[{ value: '', label: 'All subjects' }, ...(subjects.data?.items ?? []).map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))]}
        />
        <FilterSelect
          label="Faculty"
          value={facultyId}
          onChange={reset(setFacultyId)}
          options={[{ value: '', label: 'All faculty' }, ...(faculty.data?.items ?? []).map((f) => ({ value: f.id, label: f.name }))]}
        />
      </div>

      <Box className="overflow-hidden">
        {isLoading ? (
          <div className="flex flex-col gap-3 p-5" data-testid="quizzes-loading">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-2/3" />
          </div>
        ) : isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load quizzes" description={mapError(error).description} onRetry={() => refetch()} retrying={isFetching} />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-14 text-center" data-testid="quizzes-empty">
            <SearchX size={24} className="text-text-muted" aria-hidden="true" />
            <p className="text-sm text-text">{filtered || tab ? 'No quizzes match these filters' : 'No quizzes have been created yet'}</p>
            {filtered && (
              <button type="button" onClick={clearFilters} className="text-sm font-semibold text-primary-800 hover:underline">
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px]">
              <thead className="border-b border-border bg-neutral-50">
                <tr>
                  <th className={th}>Quiz</th>
                  <th className={th}>Faculty</th>
                  <th className={th}>Batches</th>
                  <th className={th}>Type</th>
                  <th className={th}>Exam date / time</th>
                  <th className={th}>Students</th>
                  <th className={th}>Status</th>
                  <th className={th}>Exam session</th>
                  <th className={th}>Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((x) => (
                  <tr
                    key={x.id}
                    className="cursor-pointer hover:bg-neutral-50"
                    onClick={() => router.push(`/admin/quizzes/${x.id}`)}
                    data-testid="quiz-row"
                  >
                    <td className={td}>
                      <span className="flex items-center gap-2">
                        {x.subject?.code && <CodeChip code={x.subject.code} />}
                        <Link href={`/admin/quizzes/${x.id}`} className="font-semibold text-text hover:underline" onClick={(e) => e.stopPropagation()}>
                          {x.title}
                        </Link>
                      </span>
                    </td>
                    <td className={cn(td, 'whitespace-nowrap')}>{x.facultyName ?? '—'}</td>
                    <td className={cn(td, 'tabular-nums text-xs')}>{(x.batchLabels ?? []).join(', ') || '—'}</td>
                    <td className={td}>{typeLabel(x.quizType)}</td>
                    <td className={cn(td, 'whitespace-nowrap')}>{when(x) ? <span className="tabular-nums">{when(x)}</span> : <span className="text-text-muted">Not scheduled</span>}</td>
                    <td className={cn(td, 'tabular-nums')}>{x.studentCount ?? '—'}</td>
                    <td className={td}>
                      <StatusChip status={x.status} />
                    </td>
                    <td className={td}>
                      {x.examSession ? (
                        <Link
                          href={`/admin/exam-sessions/${x.examSession.id}`}
                          className="text-primary-800 hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {x.examSession.name ?? 'Session'}
                        </Link>
                      ) : (
                        <span className="text-text-muted">—</span>
                      )}
                    </td>
                    <td className={cn(td, 'whitespace-nowrap tabular-nums text-xs text-text-muted')}>{timeAgo(x.updatedAt, now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          page={pager.page}
          hasPrev={pager.hasPrev}
          hasNext={!!data?.next_cursor}
          onPrev={pager.goPrev}
          onNext={() => pager.goNext(data?.next_cursor)}
        />
      </Box>
    </div>
  );
}
