'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { Alert, cn, ErrorState } from '@/components/ui';
import { examToday } from '@/lib/attachable-quizzes';
import { mapError } from '@/lib/error-mapping';
import { batchClashes, dayState, leadingBlanks, monthDays, overlapsSlot, shiftMonth, type DayState } from '@/lib/exam-calendar';
import { formatTime, formatTimeRange } from '@/lib/format-time';
import type { CalendarExam } from '@/lib/queries/types';
import { useExamCalendar } from '@/lib/queries/useExamCalendar';
import { EXAM_TYPES } from './exam-types';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const CELL: Record<DayState, string> = {
  PAST: 'border-transparent bg-neutral-100 text-text-subtle',
  CLASH: 'border-danger-border bg-danger-bg text-danger-text hover:border-danger-text',
  BUSY: 'border-warning-border bg-warning-bg text-warning-text hover:border-warning-text',
  FREE: 'border-success-border bg-success-bg text-success-text hover:border-success-text',
};

const LEGEND: { state: DayState; label: string }[] = [
  { state: 'FREE', label: 'No exams' },
  { state: 'BUSY', label: 'Other exams, your batch is free' },
  { state: 'CLASH', label: 'Your batch has an exam' },
  { state: 'PAST', label: 'Past' },
];

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const longDay = (iso: string) => asDate(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const examCount = (n: number) => `${n} exam${n === 1 ? '' : 's'}`;
const timeLabel = (e: CalendarExam) => (!e.startTime ? 'Time not set' : e.endTime ? formatTimeRange(e.startTime, e.endTime) : formatTime(e.startTime));

export interface ExamCalendarProps {
  /** The chosen date ("YYYY-MM-DD"), or "" when none is chosen. */
  value: string;
  onSelect: (date: string) => void;
  /** Batches of the quiz being planned — a day one of them already has an exam is marked. */
  batchIds: string[];
  time: string;
  durationMinutes: number;
  /** Leave this quiz out (the one being edited). */
  ignoreQuizId?: string;
}

/**
 * Month view of every exam in the system, so a faculty can see which dates are taken before asking for one. A clash is
 * only a warning: one batch may sit two exams on a day, and the admin sees real student clashes at approval.
 */
export function ExamCalendar({ value, onSelect, batchIds, time, durationMinutes, ignoreQuizId }: ExamCalendarProps) {
  const today = examToday();
  const chosen = /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '2000' ? value : '';
  const [month, setMonth] = useState((chosen || today).slice(0, 7));
  useEffect(() => {
    if (chosen) setMonth(chosen.slice(0, 7));
  }, [chosen]);

  const days = useMemo(() => monthDays(month), [month]);
  const query = useExamCalendar(days[0], days[days.length - 1]);
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarExam[]>();
    for (const e of query.data?.items ?? []) {
      if (e.quizId === ignoreQuizId) continue;
      map.set(e.date, [...(map.get(e.date) ?? []), e]);
    }
    return map;
  }, [query.data, ignoreQuizId]);

  const ready = query.isSuccess;
  const total = [...byDay.values()].reduce((n, list) => n + list.length, 0);
  const freeDays = days.filter((d) => d >= today && !byDay.has(d)).length;
  const monthName = asDate(days[0]).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <section aria-label="Exam calendar" className="flex flex-col gap-3 border-t border-border pt-4" data-testid="exam-calendar">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div>
          <h3 className="text-base font-semibold text-text">Exam calendar</h3>
          <p className="text-xs text-text-muted">Exams of all faculty. Click a date to choose it.</p>
        </div>
        <div className="flex items-center gap-1">
          {month !== today.slice(0, 7) && (
            <button
              type="button"
              onClick={() => setMonth(today.slice(0, 7))}
              className="h-9 rounded-md px-2.5 text-sm font-medium text-primary-800 hover:bg-neutral-100"
            >
              This month
            </button>
          )}
          <MonthButton label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft size={18} aria-hidden="true" />
          </MonthButton>
          <span className="w-36 text-center text-sm font-semibold text-text" aria-live="polite">
            {monthName}
          </span>
          <MonthButton label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>
            <ChevronRight size={18} aria-hidden="true" />
          </MonthButton>
        </div>
      </div>

      {query.isError ? (
        <ErrorState
          title="Couldn't load the exam calendar"
          description={mapError(query.error).description}
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <>
          <div>
            <div className="mb-1 grid grid-cols-7 gap-1 sm:gap-1.5" aria-hidden="true">
              {WEEKDAYS.map((d) => (
                <span key={d} className="text-center text-2xs font-semibold text-text-muted">
                  {d}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5" aria-busy={!ready}>
              {Array.from({ length: leadingBlanks(month) }).map((_, i) => (
                <span key={`blank-${i}`} />
              ))}
              {days.map((date) => {
                const exams = byDay.get(date) ?? [];
                const state = dayState(date, exams, batchIds, today);
                const past = state === 'PAST';
                const spoken = !ready ? 'loading' : `${exams.length ? examCount(exams.length) : 'no exams'}${state === 'CLASH' ? ', your batch has an exam' : ''}${past ? ', past' : ''}`;
                return (
                  <button
                    key={date}
                    type="button"
                    disabled={past}
                    aria-pressed={date === chosen}
                    aria-label={`${longDay(date)}: ${spoken}`}
                    data-state={ready ? state : 'LOADING'}
                    onClick={() => onSelect(date)}
                    className={cn(
                      'flex h-12 flex-col items-center justify-center rounded-md border text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:h-14',
                      // Never coloured as free before the answer is in.
                      ready || past ? CELL[state] : 'animate-pulse border-transparent bg-neutral-100 text-text-muted',
                      date === chosen && 'ring-2 ring-primary-800 ring-offset-1',
                    )}
                  >
                    <span className={cn('text-sm tabular-nums', date === today ? 'font-bold underline underline-offset-2' : 'font-semibold')}>
                      {Number(date.slice(8))}
                    </span>
                    {ready && exams.length > 0 && (
                      <span className="flex items-center gap-0.5 text-2xs leading-tight">
                        {state === 'CLASH' && <AlertTriangle size={10} className="shrink-0" aria-hidden="true" />}
                        {exams.length}
                        <span className="hidden sm:inline">{exams.length === 1 ? 'exam' : 'exams'}</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-text-muted" aria-label="What the colours mean">
            {LEGEND.filter((l) => l.state !== 'CLASH' || batchIds.length > 0).map((l) => (
              <li key={l.state} className="flex items-center gap-1.5">
                <span className={cn('h-3.5 w-3.5 rounded-sm border', CELL[l.state])} aria-hidden="true" />
                {l.state === 'BUSY' && batchIds.length === 0 ? 'Exams planned' : l.label}
              </li>
            ))}
          </ul>
          {ready && (
            <p className="text-xs text-text-muted" data-testid="calendar-summary">
              {monthName}: {examCount(total)} planned or waiting
              {days[days.length - 1] >= today && ` · ${freeDays} day${freeDays === 1 ? '' : 's'} left with no exams`}
              {batchIds.length === 0 && '. Choose a subject and batch above to see when your students already have an exam.'}
            </p>
          )}

          {chosen && chosen.slice(0, 7) === month && ready && (
            <ChosenDay
              date={chosen}
              past={chosen < today}
              exams={byDay.get(chosen) ?? []}
              batchIds={batchIds}
              time={time}
              durationMinutes={durationMinutes}
            />
          )}
        </>
      )}
    </section>
  );
}

function MonthButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-md border border-border-strong text-text hover:bg-neutral-100"
    >
      {children}
    </button>
  );
}

function ChosenDay({
  date,
  past,
  exams,
  batchIds,
  time,
  durationMinutes,
}: {
  date: string;
  past: boolean;
  exams: CalendarExam[];
  batchIds: string[];
  time: string;
  durationMinutes: number;
}) {
  const clashes = batchClashes(exams, batchIds);
  const overlapping = clashes.filter((e) => overlapsSlot(e, time, durationMinutes));
  const clashIds = new Set(clashes.map((e) => e.quizId));
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-3" data-testid="chosen-day">
      <p className="text-sm font-semibold text-text">
        {longDay(date)}
        <span className="font-normal text-text-muted"> · {exams.length ? examCount(exams.length) : 'no exams'}</span>
      </p>
      {past && <Alert color="warning">This date has already passed.</Alert>}
      {clashes.length > 0 && (
        <Alert
          color={overlapping.length ? 'danger' : 'warning'}
          title={overlapping.length ? 'Your batch has another exam at this time' : 'Your batch already has an exam on this date'}
        >
          {(overlapping.length ? overlapping : clashes).map((e) => `${e.subjectCode}, ${timeLabel(e)}`).join('; ')}.{' '}
          {overlapping.length ? 'Choose another time or date.' : 'You can still choose it at a different time.'}
        </Alert>
      )}
      {exams.length > 0 && (
        <ul className="divide-y divide-border">
          {/* The ones that matter to this quiz first. */}
          {[...clashes, ...exams.filter((e) => !clashIds.has(e.quizId))].map((e) => (
            <li key={e.quizId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5 text-sm" data-testid="calendar-exam">
              <div className="min-w-0">
                <p className="text-text">
                  <span className="font-mono text-xs font-medium">{e.subjectCode}</span> <span className="font-semibold">{e.subjectName}</span>
                  {e.quizType && <span className="text-text-muted"> · {EXAM_TYPES.find((t) => t.value === e.quizType)?.label ?? e.quizType}</span>}
                </p>
                <p className="text-xs text-text-muted">
                  Batch {e.batches.map((b) => b.label).join(', ') || '—'} · {e.mine ? 'You' : e.facultyName}
                </p>
              </div>
              <p className="text-xs sm:text-right">
                <span className="block tabular-nums text-text">{timeLabel(e)}</span>
                <span className={clashIds.has(e.quizId) ? 'font-medium text-danger-text' : 'text-text-muted'}>
                  {clashIds.has(e.quizId) ? 'Your batch · ' : ''}
                  {e.state === 'WAITING' ? 'Waiting for approval' : 'Planned'}
                </span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
