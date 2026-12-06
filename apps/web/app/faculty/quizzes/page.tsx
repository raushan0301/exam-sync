'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileText, FilterX, MoreVertical, Pencil, Plus, Search as SearchIcon, ExternalLink } from 'lucide-react';
import { Dropdown, ErrorState, IconButton, Pagination, SkeletonText, StatusBadge, cn } from '@/components/ui';
import { useQuizzes } from '@/lib/queries/useQuizzes';
import type { Quiz, QuizStatus } from '@/lib/queries/types';

type Tab = 'ALL' | QuizStatus;

const TABS: { value: Tab; label: string; chip: string }[] = [
  { value: 'ALL', label: 'All', chip: 'bg-neutral-100 text-text-muted' },
  { value: 'DRAFT', label: 'Draft', chip: 'bg-neutral-100 text-text-muted' },
  { value: 'SUBMITTED', label: 'Submitted', chip: 'bg-info-bg text-info-text' },
  { value: 'APPROVED', label: 'Approved', chip: 'bg-success-bg text-success-text' },
  { value: 'REJECTED', label: 'Rejected', chip: 'bg-danger-bg text-danger-text' },
  { value: 'SUSPENDED', label: 'Suspended', chip: 'bg-warning-bg text-warning-text' },
];

const PAGE_SIZE = 25;
const EDITABLE: QuizStatus[] = ['DRAFT', 'REJECTED', 'SUSPENDED'];

function relative(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 60) return mins < 1 ? 'just now' : `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function sessionDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

const QUIZ_TYPE_LABEL: Record<string, string> = { QUIZ: 'Quiz', MID_TERM: 'Mid-Term', MIDTERM: 'Mid-Term', END_TERM: 'End-Term', FINAL: 'End-Term', PRACTICAL: 'Practical' };
const quizTypeLabel = (t: string | null) => (t ? (QUIZ_TYPE_LABEL[t] ?? t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, '-')) : null);

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <label className="relative">
      <span className="sr-only">{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 rounded-md border border-border bg-surface pl-3 pr-8 text-sm text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
      >
        <option value="">{label}: All</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * FACULTY "My Quizzes": status tabs with counts, search (title / subject), year, semester and subject filters, and a
 * table with the exam session each quiz is in and the admin's reason on rejected ones. A faculty's own quizzes are few,
 * so every page is fetched once (`all`) and filtered here; GET /quizzes self-scopes server-side (BR-046).
 */
export default function FacultyQuizzesPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTab = (searchParams?.get('status') ?? 'ALL').toUpperCase() as Tab;
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.value === initialTab) ? initialTab : 'ALL');
  const [q, setQ] = useState('');
  const [year, setYear] = useState('');
  const [semester, setSemester] = useState('');
  const [subject, setSubject] = useState('');
  const [page, setPage] = useState(0);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuizzes({ all: true });
  const all = useMemo(() => [...(data?.items ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [data]);

  const options = useMemo(() => {
    const years = [...new Set(all.map((x) => x.academicYear))].sort().reverse();
    const sems = [...new Set(all.map((x) => x.semester))].sort((a, b) => a - b);
    const subjects = new Map<string, string>();
    for (const x of all) subjects.set(x.subjectId, x.subject ? `${x.subject.code} · ${x.subject.name}` : x.subjectId);
    return {
      years: years.map((y) => ({ value: y, label: y })),
      sems: sems.map((s) => ({ value: String(s), label: `Sem ${s}` })),
      subjects: [...subjects].map(([value, label]) => ({ value, label })),
    };
  }, [all]);

  // Everything but the tab narrows both the rows and the tab counts.
  const needle = q.trim().toLowerCase();
  const filtered = all.filter(
    (x) =>
      (!year || x.academicYear === year) &&
      (!semester || String(x.semester) === semester) &&
      (!subject || x.subjectId === subject) &&
      (!needle || [x.title, x.subject?.code, x.subject?.name].some((f) => f?.toLowerCase().includes(needle))),
  );
  const counts = (t: Tab) => (t === 'ALL' ? filtered.length : filtered.filter((x) => x.status === t).length);
  const rows = tab === 'ALL' ? filtered : filtered.filter((x) => x.status === tab);
  const pageRows = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const filtersOn = !!(needle || year || semester || subject || tab !== 'ALL');

  const reset = () => {
    setQ('');
    setYear('');
    setSemester('');
    setSubject('');
    setTab('ALL');
    setPage(0);
  };
  const open = (x: Quiz, edit = false) => router.push(`/faculty/quizzes/${x.id}${edit ? '?edit=1' : ''}`);
  const newQuiz = (
    <Link
      href="/faculty/quizzes/new"
      className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary-700 px-4 text-sm font-medium text-white hover:bg-primary-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
    >
      <Plus size={16} aria-hidden="true" />
      New quiz
    </Link>
  );

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-text">My Quizzes</h1>
          <p className="mt-1 text-sm text-text-muted">Create quizzes for the subjects you teach and send them for approval.</p>
        </div>
        {newQuiz}
      </header>

      <section aria-label="Quizzes" className="rounded-xl border border-border bg-surface shadow-sm">
        <div role="tablist" aria-label="Quiz status" className="flex gap-1 overflow-x-auto border-b border-border px-4">
          {TABS.map((t) => (
            <button
              key={t.value}
              role="tab"
              type="button"
              aria-selected={tab === t.value}
              onClick={() => {
                setTab(t.value);
                setPage(0);
              }}
              className={cn(
                '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium',
                tab === t.value ? 'border-primary-700 text-primary-800' : 'border-transparent text-text-muted hover:text-text',
              )}
            >
              {t.label}
              <span className={cn('rounded px-1.5 font-mono text-xs', t.chip)}>{isLoading ? '–' : counts(t.value)}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
          <label className="relative min-w-[240px] flex-1">
            <span className="sr-only">Search quizzes</span>
            <SearchIcon size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
              placeholder="Search quizzes or subject codes"
              className="h-9 w-full rounded-md border border-border bg-surface pl-9 pr-3 text-sm text-text placeholder:text-text-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            />
          </label>
          <FilterSelect label="Academic year" value={year} onChange={(v) => (setYear(v), setPage(0))} options={options.years} />
          <FilterSelect label="Semester" value={semester} onChange={(v) => (setSemester(v), setPage(0))} options={options.sems} />
          <FilterSelect label="Subject" value={subject} onChange={(v) => (setSubject(v), setPage(0))} options={options.subjects} />
        </div>

        {isLoading ? (
          <div className="p-5">
            <SkeletonText lines={5} />
          </div>
        ) : isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load quizzes" description={(error as Error)?.message} onRetry={() => refetch()} retrying={isFetching} />
          </div>
        ) : all.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center" data-testid="quizzes-empty">
            <span className="rounded-full bg-neutral-100 p-3 text-text-muted" aria-hidden="true">
              <FileText size={22} />
            </span>
            <p className="text-base font-semibold text-text">No quizzes yet — create one for a subject you teach</p>
            <p className="max-w-md text-sm text-text-muted">Once an admin approves it, your quiz can be added to an exam session.</p>
            <div className="mt-2">{newQuiz}</div>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center" data-testid="quizzes-filtered-empty">
            <span className="rounded-full bg-neutral-100 p-3 text-text-muted" aria-hidden="true">
              <FilterX size={22} />
            </span>
            <p className="text-base font-semibold text-text">No quizzes match your filters</p>
            <button type="button" onClick={reset} className="mt-2 h-9 rounded-md border border-border px-4 text-sm font-medium text-text hover:bg-neutral-50">
              Clear filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-[13px]">
              <thead>
                <tr className="border-b border-border bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Year / Semester</th>
                  <th className="px-4 py-3">Exam session</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Updated</th>
                  <th className="px-4 py-3 text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((x) => (
                  <tr
                    key={x.id}
                    data-testid="quiz-row"
                    onClick={() => open(x)}
                    className={cn('cursor-pointer border-b border-border last:border-0 hover:bg-neutral-50', x.status === 'REJECTED' && 'bg-danger-bg/40')}
                  >
                    <td className="px-4 py-3 align-top">
                      <Link href={`/faculty/quizzes/${x.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-text hover:underline">
                        {x.title}
                      </Link>
                      {quizTypeLabel(x.quizType) && <p className="text-xs text-text-muted">{quizTypeLabel(x.quizType)}</p>}
                      {x.status === 'REJECTED' && (
                        <p className="mt-1 text-xs text-danger-text" data-testid="rejection-reason">
                          {x.rejectionReason ? `Admin reason: ${x.rejectionReason}` : 'Rejected by admin'}{' '}
                          <Link href={`/faculty/quizzes/${x.id}?edit=1`} onClick={(e) => e.stopPropagation()} className="font-semibold text-primary-800 hover:underline">
                            Fix and resubmit
                          </Link>
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span className="font-mono text-text">{x.subject?.code ?? '—'}</span>
                      {x.subject?.name && <p className="text-xs text-text-muted">{x.subject.name}</p>}
                    </td>
                    <td className="px-4 py-3 align-top font-mono text-text-muted">
                      {x.academicYear} · Sem {x.semester}
                    </td>
                    <td className="px-4 py-3 align-top">
                      {x.examSession ? (
                        <Link
                          href={`/faculty/exam-sessions/${x.examSession.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-semibold text-primary-800 hover:underline"
                        >
                          {x.examSession.name ?? 'Exam session'}
                          {x.examSession.sessionDate && <span className="block font-mono text-xs font-normal text-text-muted">{sessionDay(x.examSession.sessionDate)}</span>}
                        </Link>
                      ) : x.status === 'APPROVED' ? (
                        <span className="text-text-muted">Not in a session</span>
                      ) : (
                        <span className="text-text-subtle">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top">
                      <StatusBadge status={x.status} />
                    </td>
                    <td className="px-4 py-3 align-top text-text-muted">{relative(x.updatedAt)}</td>
                    <td className="px-4 py-3 text-right align-top" onClick={(e) => e.stopPropagation()}>
                      <Dropdown
                        trigger={<IconButton icon={<MoreVertical size={16} />} aria-label={`Actions for ${x.title}`} size="sm" />}
                        items={[
                          { label: 'Open', icon: <ExternalLink size={14} aria-hidden="true" />, onSelect: () => open(x) },
                          ...(EDITABLE.includes(x.status)
                            ? [{ label: x.status === 'DRAFT' ? 'Edit' : 'Edit and resubmit', icon: <Pencil size={14} aria-hidden="true" />, onSelect: () => open(x, true) }]
                            : []),
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {rows.length > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-text-muted">
            <span>
              Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, rows.length)} of {rows.length}
            </span>
            <Pagination hasPrev={page > 0} hasNext={(page + 1) * PAGE_SIZE < rows.length} onPrev={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} />
          </div>
        )}
      </section>
    </div>
  );
}
