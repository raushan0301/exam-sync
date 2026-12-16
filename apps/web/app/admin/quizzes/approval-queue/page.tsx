'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { cn } from '@/components/ui/utils';
import {
  Chip,
  CodeChip,
  FilterPill,
  FilterSelect,
  SearchField,
  SplitView,
  hhmm,
  longDate,
  timeAgo,
  useOpenParam,
  useWide,
} from '@/components/admin/AdminBits';
import { QuizReviewPanel } from '@/components/admin/QuizReviewPanel';
import { useQuizzes } from '@/lib/queries/useQuizzes';
import { mapError } from '@/lib/error-mapping';
import { useNow } from '@/lib/useNow';
import type { Quiz } from '@/lib/queries/types';

function ageTone(iso: string, now: number): string {
  const days = (now - new Date(iso).getTime()) / 86_400_000;
  return days >= 5 ? 'text-danger-text' : days >= 2 ? 'text-warning-text' : 'text-text-muted';
}

function QueueCard({ quiz, selected, onSelect, now }: { quiz: Quiz; selected: boolean; onSelect: () => void; now: number }) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        data-testid="queue-item"
        className={cn(
          'flex w-full flex-col gap-1 border-b border-l-[3px] border-b-border px-4 py-3.5 text-left transition-colors',
          selected ? 'border-l-primary-900 bg-primary-50/70' : 'border-l-transparent hover:bg-neutral-50',
        )}
      >
        <span className="flex items-start justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            {quiz.subject?.code && <CodeChip code={quiz.subject.code} />}
            <span className="truncate text-sm font-semibold text-text">{quiz.title}</span>
          </span>
          <span className={cn('shrink-0 text-2xs font-semibold', ageTone(quiz.updatedAt, now))}>submitted {timeAgo(quiz.updatedAt, now)}</span>
        </span>
        <span className="truncate text-xs text-text-muted">
          {quiz.facultyName ?? 'Faculty'}
          {quiz.batchLabels?.length ? ` · Batches ${quiz.batchLabels.join(', ')}` : ''}
        </span>
        <span className="flex items-center justify-between gap-2 text-xs">
          <span className="tabular-nums text-text">
            {quiz.preferredDate ? `${longDate(quiz.preferredDate)} · ${hhmm(quiz.preferredTime)}` : 'No date yet'}
          </span>
          <span className="text-text-muted">{quiz.studentCount ?? 0} students</span>
        </span>
        {(quiz.waitingForShare ?? []).length > 0 && (
          <span className="mt-1">
            <Chip tone="warning">
              Waiting for {quiz.waitingForShare![0].ownerName} to share {quiz.waitingForShare![0].room}
            </Chip>
          </span>
        )}
      </button>
    </li>
  );
}

/**
 * Screen 32 — quizzes waiting for the exam cell. A narrow queue (department chips, search, oldest/newest first) on the
 * left and the selected quiz's review on the right. Data: GET /quizzes?status=SUBMITTED (every page, so the counts and
 * filters cover the whole queue).
 */
export default function ApprovalQueuePage() {
  const now = useNow(60_000);
  const wide = useWide();
  const { data, isLoading, isError, refetch, isFetching, error } = useQuizzes({ status: 'SUBMITTED', all: true });
  const [selectedId, setSelectedId] = useOpenParam();
  const [dept, setDept] = useState('');
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState<'oldest' | 'newest'>('oldest');

  const all = useMemo(() => data?.items ?? [], [data]);
  const departments = useMemo(() => [...new Set(all.map((q) => q.subject?.departmentCode).filter((c): c is string => !!c))].sort(), [all]);
  const needle = search.trim().toLowerCase();
  const items = all
    .filter((q) => !dept || q.subject?.departmentCode === dept)
    .filter((q) => !needle || [q.title, q.subject?.code, q.subject?.name, q.facultyName].some((v) => v?.toLowerCase().includes(needle)))
    .sort((a, b) => (order === 'oldest' ? a.updatedAt.localeCompare(b.updatedAt) : b.updatedAt.localeCompare(a.updatedAt)));
  const selected = all.find((q) => q.id === selectedId);

  // Wide screens open the first quiz straight away, like an inbox (once — closing the panel keeps it closed).
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !wide || isLoading) return;
    autoOpened.current = true;
    if (!selectedId && items.length > 0) setSelectedId(items[0].id);
  }, [wide, isLoading, selectedId, items, setSelectedId]);

  function afterDecision() {
    const index = items.findIndex((q) => q.id === selectedId);
    const next = items[index + 1] ?? items[index - 1];
    setSelectedId(wide && next ? next.id : null);
  }

  const list = (
    <div className="flex min-h-full flex-col bg-surface">
      <div className="flex flex-col gap-3 border-b border-border px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="flex items-center gap-2 whitespace-nowrap text-xl font-semibold text-text">
            Approval queue
            {!isLoading && <Chip tone="warning">{all.length} waiting</Chip>}
          </h1>
        </div>
        {departments.length > 1 && (
          <div className="flex flex-wrap gap-1.5" aria-label="Department">
            <FilterPill active={!dept} onClick={() => setDept('')}>
              All
            </FilterPill>
            {departments.map((d) => (
              <FilterPill key={d} active={dept === d} onClick={() => setDept(d)}>
                {d}
              </FilterPill>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <SearchField
            value={search}
            onChange={setSearch}
            label="Filter the queue"
            placeholder="Search…"
            className="flex-1"
          />
          <FilterSelect
            label="Order"
            value={order}
            onChange={(v) => setOrder(v as 'oldest' | 'newest')}
            className="w-[138px] shrink-0"
            options={[
              { value: 'oldest', label: 'Oldest first' },
              { value: 'newest', label: 'Newest first' },
            ]}
          />
        </div>
      </div>
      {isLoading ? (
        <div className="flex flex-col gap-2 p-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : isError ? (
        <div className="p-4">
          <ErrorState
            title="Couldn't load the approval queue"
            description={mapError(error).description}
            onRetry={() => refetch()}
            retrying={isFetching}
          />
        </div>
      ) : items.length === 0 ? (
        <p className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-text-muted" data-testid="queue-empty">
          <CheckCircle2 size={16} aria-hidden="true" />
          {all.length === 0 ? 'All caught up — no quizzes waiting' : 'No quizzes match these filters'}
        </p>
      ) : (
        <ul>
          {items.map((q) => (
            <QueueCard key={q.id} quiz={q} selected={q.id === selectedId} onSelect={() => setSelectedId(q.id)} now={now} />
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <SplitView
      listWidth="xl:w-[360px]"
      list={list}
      onClosePanel={() => setSelectedId(null)}
      panel={
        selectedId ? (
          <QuizReviewPanel key={selectedId} quizId={selectedId} row={selected} onClose={() => setSelectedId(null)} onDone={afterDecision} />
        ) : null
      }
    />
  );
}
