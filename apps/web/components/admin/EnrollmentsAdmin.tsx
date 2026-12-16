'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileUp, Info, X } from 'lucide-react';
import { ConfirmationDialog, ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { BulkImportModal } from '@/components/bulk-import/BulkImportModal';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import {
  AdminPageHeader,
  Box,
  FilterSelect,
  MonoTag,
  Pager,
  SearchField,
  StatusChip,
  UnderlineTabs,
  outlineBtn,
  shortDate,
  solidBtn,
  td,
  th,
  useDebouncedValue,
} from '@/components/admin/AdminBits';
import { useSubjects } from '@/lib/queries/useSubjects';
import { useBatches } from '@/lib/queries/useBatches';
import { usePrograms } from '@/lib/queries/usePrograms';
import { useStudentsForBatches } from '@/lib/queries/useStudents';
import { useEnrollments } from '@/lib/queries/useEnrollments';
import {
  downloadEnrollmentTemplate,
  useBulkEnroll,
  useBulkImportEnrollments,
  useUpdateEnrollmentStatus,
} from '@/lib/mutations/useEnrollmentMutations';
import { fetchImportJob } from '@/lib/mutations/useStudentMutations';
import { mapError } from '@/lib/error-mapping';
import type { Batch, EnrollmentRow, Subject } from '@/lib/queries/types';

type Tab = 'section' | 'current';
const SEMESTERS = [1, 2, 3, 4, 5, 6, 7, 8];
const batchName = (b: Batch) => b.subsection || `${b.section}`;

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="border-b border-border px-5 py-4 last:border-b-0" aria-label={`Step ${n}: ${title}`}>
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-text">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-900 text-xs font-semibold text-white">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

const inputCls =
  'h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';

/** Screen 41 · Enrollments: enroll whole sections in one subject, and browse/drop current enrollments. */
export function EnrollmentsAdmin() {
  const [tab, setTab] = useState<Tab>('section');
  const [importOpen, setImportOpen] = useState(false);
  const bulkImport = useBulkImportEnrollments();
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      <AdminPageHeader
        eyebrow="People"
        title="Enrollments"
        subtitle="Put students on a subject for an academic year and semester."
        actions={
          <button type="button" className={outlineBtn} onClick={() => setImportOpen(true)}>
            <FileUp size={15} aria-hidden="true" /> Import CSV
          </button>
        }
      />
      <UnderlineTabs
        label="Enrollment views"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'section', label: 'Enroll by section' },
          { value: 'current', label: 'Current enrollments' },
        ]}
      />
      {tab === 'section' ? <EnrollBySection /> : <CurrentEnrollments />}
      <BulkImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        entityLabel="Enrollment"
        onDownloadTemplate={downloadEnrollmentTemplate}
        onUpload={(file) => bulkImport.mutateAsync(file)}
        onPollJob={fetchImportJob}
      />
    </div>
  );
}

function EnrollBySection() {
  const qc = useQueryClient();
  const subjects = useSubjects({ all: true });
  const batches = useBatches({ all: true });
  const programs = usePrograms({ all: true });
  const [subjectSearch, setSubjectSearch] = useState('');
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [academicYear, setAcademicYear] = useState(String(new Date().getFullYear()));
  const [semester, setSemester] = useState(1);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [deselected, setDeselected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<{ enrolled: number; skipped: number; failed: number; label: string } | null>(null);
  const bulk = useBulkEnroll();

  const activeSubjects = (subjects.data?.items ?? []).filter((s) => s.isActive);
  const subject = activeSubjects.find((s) => s.id === subjectId) ?? null;
  const q = subjectSearch.trim().toLowerCase();
  const shownSubjects = q ? activeSubjects.filter((s) => `${s.code} ${s.name}`.toLowerCase().includes(q)) : activeSubjects;

  // Sections that can take this subject: its program's batches, or every program in its department.
  const sectionChoices = useMemo(() => {
    if (!subject) return [];
    const programIds = subject.programId
      ? new Set([subject.programId])
      : new Set((programs.data?.items ?? []).filter((p) => p.departmentId === subject.departmentId).map((p) => p.id));
    return (batches.data?.items ?? [])
      .filter((b) => b.status === 'ACTIVE' && programIds.has(b.programId))
      .sort((a, b) => a.year.localeCompare(b.year) || batchName(a).localeCompare(batchName(b)));
  }, [subject, programs.data, batches.data]);

  const students = useStudentsForBatches(batchIds);
  const enrolled = useEnrollments({
    subjectId: subjectId ?? undefined,
    academicYear,
    semester,
    all: true,
    enabled: !!subjectId && !!academicYear.trim(),
  });
  const enrolledIds = useMemo(() => new Set((enrolled.data?.items ?? []).map((e) => e.studentId)), [enrolled.data]);
  const batchById = useMemo(() => new Map((batches.data?.items ?? []).map((b) => [b.id, b])), [batches.data]);
  const rows = useMemo(() => [...students.items].sort((a, b) => a.rollNumber.localeCompare(b.rollNumber)), [students.items]);
  const ready = rows.filter((s) => !enrolledIds.has(s.id));
  const selected = ready.filter((s) => !deselected.has(s.id));
  const already = rows.length - ready.length;

  function pickSubject(s: Subject) {
    setSubjectId(s.id);
    setBatchIds([]);
    setDeselected(new Set());
    setResult(null);
  }
  function toggleBatch(id: string) {
    setBatchIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
    setResult(null);
  }
  function toggleStudent(id: string) {
    setDeselected((d) => {
      const next = new Set(d);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const allSelected = ready.length > 0 && selected.length === ready.length;
  const sectionNames = batchIds
    .map((id) => batchById.get(id))
    .filter(Boolean)
    .map((b) => batchName(b!));
  const termLabel = `${academicYear.trim()}, Sem ${semester}`;

  async function enroll() {
    if (!subject || !selected.length) return;
    setResult(null);
    let job;
    try {
      job = await bulk.mutateAsync(
        selected.map((s) => ({ student_id: s.id, subject_id: subject.id, batch_id: s.batchId, academic_year: academicYear.trim(), semester })),
      );
    } catch {
      return; // shown in the error banner
    }
    const conflicts = job.results.filter((r) => r.status === 'FAILURE' && /already/i.test(r.error ?? '')).length;
    setResult({
      enrolled: job.successCount,
      skipped: already + conflicts,
      failed: job.failureCount - conflicts,
      label: `${subject.code} (${termLabel})`,
    });
    setDeselected(new Set());
    await Promise.all([qc.invalidateQueries({ queryKey: ['enrollments'] }), qc.invalidateQueries({ queryKey: ['subjects'] })]);
  }

  if (subjects.isError || batches.isError)
    return (
      <ErrorState
        title="Couldn't load subjects and sections"
        description={mapError(subjects.error ?? batches.error).description}
        onRetry={() => (subjects.refetch(), batches.refetch())}
      />
    );

  return (
    <div className="flex flex-col gap-4">
      {result && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-success-text/30 bg-success-bg px-4 py-3 text-sm text-success-text"
        >
          <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p className="flex-1">
            <strong>Enrolled {result.enrolled}</strong> in {result.label}
            {result.skipped > 0 && ` · ${result.skipped} skipped (already enrolled)`}
            {result.failed > 0 && ` · ${result.failed} failed`}
          </p>
          <button type="button" aria-label="Dismiss" onClick={() => setResult(null)} className="rounded p-0.5 hover:bg-success-text/10">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {bulk.isError && (
        <div role="alert" className="rounded-lg border border-danger-text/30 bg-danger-bg px-4 py-3 text-sm text-danger-text">
          {mapError(bulk.error).description}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]">
        <Box className="self-start">
          <Step n={1} title="Subject">
            <SearchField value={subjectSearch} onChange={setSubjectSearch} label="Search subjects" placeholder="Search code or name" />
            <div role="radiogroup" aria-label="Subject" className="mt-2 max-h-[240px] overflow-y-auto rounded-md border border-border">
              {subjects.isLoading ? (
                <div className="flex flex-col gap-2 p-3">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ) : shownSubjects.length === 0 ? (
                <p className="px-3 py-4 text-sm text-text-muted">No subjects match.</p>
              ) : (
                shownSubjects.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={s.id === subjectId}
                    onClick={() => pickSubject(s)}
                    className={cn(
                      'flex w-full items-center gap-3 border-b border-border px-3 py-2 text-left text-sm last:border-b-0',
                      s.id === subjectId ? 'bg-primary-50' : 'hover:bg-neutral-50',
                    )}
                  >
                    <MonoTag className="font-mono">{s.code}</MonoTag>
                    <span className="min-w-0 flex-1 truncate text-text">{s.name}</span>
                    {s.id === subjectId && <CheckCircle2 size={16} className="shrink-0 text-primary-800" aria-hidden="true" />}
                  </button>
                ))
              )}
            </div>
          </Step>
          <Step n={2} title="Academic year and semester">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-medium text-text-muted">
                Academic year
                <input value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} className={cn(inputCls, 'mt-1')} placeholder="2026" />
              </label>
              <label className="text-xs font-medium text-text-muted">
                Semester
                <select value={semester} onChange={(e) => setSemester(Number(e.target.value))} className={cn(inputCls, 'mt-1')}>
                  {SEMESTERS.map((n) => (
                    <option key={n} value={n}>
                      Semester {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </Step>
          <Step n={3} title="Sections">
            {!subject ? (
              <p className="text-sm text-text-muted">Pick a subject first.</p>
            ) : sectionChoices.length === 0 ? (
              <p className="text-sm text-text-muted">No active sections in {subject.code}&apos;s program.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {sectionChoices.map((b) => {
                  const on = batchIds.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleBatch(b.id)}
                      className={cn(
                        'inline-flex min-h-[32px] items-center gap-2 rounded-full border px-3 text-sm font-medium',
                        on ? 'border-primary-800 bg-primary-50 text-primary-900' : 'border-border bg-surface text-text hover:bg-neutral-50',
                      )}
                    >
                      {batchName(b)}
                      <span className="text-xs font-normal text-text-muted">
                        {b.year}
                        {b.studentCount != null && ` · ${b.studentCount}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Step>
        </Box>

        <Box className="flex min-h-[420px] flex-col" testId="enroll-students">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-4">
            <h2 className="text-base font-semibold text-text">
              {batchIds.length ? `Students in ${sectionNames.join(' & ')} (${rows.length} total)` : 'Students'}
            </h2>
            {batchIds.length > 0 && !students.isLoading && (
              <span className="text-sm text-text-muted">
                {ready.length} selectable · {already} already enrolled
              </span>
            )}
          </div>
          {!subject || !batchIds.length ? (
            <div className="flex flex-1 items-center justify-center px-6 py-14 text-center text-sm text-text-muted">
              <p className="flex max-w-xs flex-col items-center gap-2">
                <Info size={20} aria-hidden="true" />
                {subject ? 'Pick one or more sections to list their students.' : 'Pick a subject, a term and the sections to enroll.'}
              </p>
            </div>
          ) : students.isLoading || enrolled.isLoading ? (
            <div className="flex flex-col gap-2 p-5">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : students.isError || enrolled.isError ? (
            <div className="p-5">
              <ErrorState title="Couldn't load the students" description="Try again in a moment." onRetry={() => enrolled.refetch()} />
            </div>
          ) : (
            <div className="max-h-[520px] min-h-0 flex-1 overflow-auto">
              <table className="w-full min-w-[560px]">
                <thead className="sticky top-0 bg-neutral-50">
                  <tr className="border-b border-border">
                    <th className={cn(th, 'w-10')}>
                      <input
                        type="checkbox"
                        aria-label="Select all ready students"
                        checked={allSelected}
                        disabled={!ready.length}
                        onChange={() => setDeselected(allSelected ? new Set(ready.map((s) => s.id)) : new Set())}
                        className="h-4 w-4 accent-primary-900"
                      />
                    </th>
                    <th className={th}>Roll no.</th>
                    <th className={th}>Name</th>
                    <th className={th}>Batch</th>
                    <th className={th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const isEnrolled = enrolledIds.has(s.id);
                    const b = batchById.get(s.batchId);
                    return (
                      <tr key={s.id} className={cn('border-b border-border last:border-b-0', isEnrolled && 'bg-neutral-50 text-text-muted')}>
                        <td className={td}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${s.name}`}
                            checked={!isEnrolled && !deselected.has(s.id)}
                            disabled={isEnrolled}
                            onChange={() => toggleStudent(s.id)}
                            className="h-4 w-4 accent-primary-900"
                          />
                        </td>
                        <td className={cn(td, 'font-mono text-xs')}>{s.rollNumber}</td>
                        <td className={cn(td, isEnrolled && 'text-text-muted')}>{s.name}</td>
                        <td className={cn(td, 'text-text-muted')}>{b ? `${b.year} · ${batchName(b)}` : '—'}</td>
                        <td className={td}>
                          {isEnrolled ? (
                            <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-text-muted">Already enrolled</span>
                          ) : (
                            <span className="rounded bg-success-bg px-2 py-0.5 text-xs font-semibold text-success-text">Ready</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
            <span className="text-sm text-text-muted">
              {selected.length} selected · {already} already enrolled
            </span>
            <button
              type="button"
              className={solidBtn}
              disabled={!subject || !selected.length || !academicYear.trim() || bulk.isPending}
              onClick={enroll}
            >
              {bulk.isPending
                ? 'Enrolling…'
                : subject
                  ? `Enroll ${selected.length} student${selected.length === 1 ? '' : 's'} in ${subject.code} (${termLabel})`
                  : 'Enroll students'}
            </button>
          </div>
        </Box>
      </div>
    </div>
  );
}

function CurrentEnrollments() {
  const qc = useQueryClient();
  const subjects = useSubjects({ all: true });
  const [subjectId, setSubjectId] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [semester, setSemester] = useState('');
  const [status, setStatus] = useState<EnrollmentRow['status'] | ''>('ENROLLED');
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const debouncedYear = useDebouncedValue(academicYear);
  const pager = useCursorPager();
  const list = useEnrollments({
    subjectId: subjectId || undefined,
    academicYear: debouncedYear || undefined,
    semester: semester ? Number(semester) : undefined,
    status: status || undefined,
    search: debounced || undefined,
    cursor: pager.cursor,
    limit: 50,
  });
  const drop = useUpdateEnrollmentStatus();
  const [dropping, setDropping] = useState<EnrollmentRow | null>(null);
  const items = list.data?.items ?? [];
  const filter =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      pager.reset();
    };

  async function confirmDrop() {
    if (!dropping) return;
    try {
      await drop.mutateAsync({ id: dropping.id, status: 'DROPPED' });
    } catch {
      return; // shown inside the dialog
    }
    setDropping(null);
    await Promise.all([qc.invalidateQueries({ queryKey: ['enrollments'] }), qc.invalidateQueries({ queryKey: ['subjects'] })]);
  }

  return (
    <div className="flex flex-col gap-4">
      <Box className="flex flex-wrap items-center gap-2 p-3">
        <SearchField
          value={search}
          onChange={filter(setSearch)}
          label="Search enrollments"
          placeholder="Roll no. or student name"
          className="w-full sm:w-64"
        />
        <FilterSelect
          label="Subject"
          value={subjectId}
          onChange={filter(setSubjectId)}
          className="max-w-[260px]"
          options={[
            { value: '', label: 'All subjects' },
            ...(subjects.data?.items ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
          ]}
        />
        <input
          aria-label="Academic year"
          placeholder="Academic year"
          value={academicYear}
          onChange={(e) => filter(setAcademicYear)(e.target.value)}
          className={cn(inputCls, 'w-36')}
        />
        <FilterSelect
          label="Semester"
          value={semester}
          onChange={filter(setSemester)}
          options={[{ value: '', label: 'All semesters' }, ...SEMESTERS.map((n) => ({ value: String(n), label: `Semester ${n}` }))]}
        />
        <FilterSelect
          label="Status"
          value={status}
          onChange={filter((v: string) => setStatus(v as EnrollmentRow['status'] | ''))}
          options={[
            { value: '', label: 'All statuses' },
            { value: 'ENROLLED', label: 'Enrolled' },
            { value: 'DROPPED', label: 'Dropped' },
            { value: 'COMPLETED', label: 'Completed' },
          ]}
        />
      </Box>
      <Box testId="current-enrollments">
        {list.isLoading ? (
          <div className="flex flex-col gap-2 p-5">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : list.isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load enrollments" description={mapError(list.error).description} onRetry={() => list.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <p className="px-5 py-14 text-center text-sm text-text-muted">No enrollments match these filters.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="bg-neutral-50">
                <tr className="border-b border-border">
                  <th className={th}>Roll no.</th>
                  <th className={th}>Student</th>
                  <th className={th}>Batch</th>
                  <th className={th}>Subject</th>
                  <th className={th}>Term</th>
                  <th className={th}>Status</th>
                  <th className={th}>Enrolled</th>
                  <th className={cn(th, 'text-right')}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id} className="border-b border-border last:border-b-0">
                    <td className={cn(td, 'font-mono text-xs')}>{e.rollNumber}</td>
                    <td className={td}>{e.studentName}</td>
                    <td className={cn(td, 'text-text-muted')}>{e.batchLabel}</td>
                    <td className={td}>
                      <MonoTag className="font-mono">{e.subjectCode}</MonoTag> <span className="text-text-muted">{e.subjectName}</span>
                    </td>
                    <td className={cn(td, 'whitespace-nowrap text-text-muted')}>
                      {e.academicYear} · Sem {e.semester}
                    </td>
                    <td className={td}>
                      {e.status === 'ENROLLED' ? <StatusChip status="ACTIVE" label="Enrolled" /> : <StatusChip status={e.status} />}
                    </td>
                    <td className={cn(td, 'whitespace-nowrap text-text-muted')}>{shortDate(e.enrolledAt)}</td>
                    <td className={cn(td, 'text-right')}>
                      {e.status === 'ENROLLED' && (
                        <button type="button" onClick={() => setDropping(e)} className="text-sm font-medium text-danger-text hover:underline">
                          Drop
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          page={pager.page}
          hasPrev={pager.hasPrev}
          hasNext={!!list.data?.next_cursor}
          onPrev={pager.goPrev}
          onNext={() => pager.goNext(list.data?.next_cursor)}
        />
      </Box>
      <ConfirmationDialog
        open={!!dropping}
        onOpenChange={(o) => {
          if (!o) {
            setDropping(null);
            drop.reset();
          }
        }}
        title={`Drop ${dropping?.studentName ?? ''} from ${dropping?.subjectCode ?? ''}?`}
        description="They stop counting as enrolled in this subject for the term. The enrollment record is kept, with the date it was dropped."
        confirmLabel="Drop"
        destructive
        loading={drop.isPending}
        onConfirm={confirmDrop}
        error={drop.isError ? mapError(drop.error).description : null}
      />
    </div>
  );
}
