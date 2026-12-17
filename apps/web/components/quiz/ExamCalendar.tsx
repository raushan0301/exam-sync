'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Alert, cn, ErrorState } from '@/components/ui';
import { CELL, EntryLines, ExamList, Legend, MonthNav, WEEKDAYS, examCount, longDay, monthLabel, timeLabel } from '@/components/calendar/calendar-parts';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { examToday } from '@/lib/attachable-quizzes';
import { mapError } from '@/lib/error-mapping';
import { batchClashes, byDate, dayState, dayTone, holidayOn, leadingBlanks, monthDays, overlapsSlot, periodOn, type DayTone } from '@/lib/exam-calendar';
import type { CalendarEntry, CalendarExam, ExamPlan } from '@/lib/queries/types';
import { useExamCalendar } from '@/lib/queries/useExamCalendar';
import { useExamPlan } from '@/lib/queries/useExamPlan';
import { BestDates, SlotNotes } from './ExamPlanHints';

const LEGEND: { state: DayTone; label: string }[] = [
  { state: 'FREE', label: 'No exams' },
  { state: 'BUSY', label: 'Other exams, your batch is free' },
  { state: 'CLASH', label: 'Your batch has an exam' },
  { state: 'PERIOD', label: 'Exam period' },
  { state: 'HOLIDAY', label: 'Holiday' },
  { state: 'PAST', label: 'Past' },
];
const HOVER: Partial<Record<DayTone, string>> = {
  CLASH: 'hover:opacity-90',
  PERIOD: 'hover:border-danger-text',
  BUSY: 'hover:border-warning-text',
  FREE: 'hover:border-success-text',
};

export interface ExamCalendarProps {
  /** The chosen date ("YYYY-MM-DD"), or "" when none is chosen. */
  value: string;
  onSelect: (date: string) => void;
  /** Batches of the quiz being planned — a day one of them already has an exam is marked. */
  batchIds: string[];
  time: string;
  durationMinutes: number;
  studentCount: number;
  /** Leave this quiz out (the one being edited). */
  ignoreQuizId?: string;
}

/**
 * Month view of every exam in the system, so a faculty can see which dates are taken before asking for one. A clash is
 * only a warning: one batch may sit two exams on a day, and the admin sees real student clashes at approval. A holiday
 * cannot be chosen.
 */
export function ExamCalendar({ value, onSelect, batchIds, time, durationMinutes, studentCount, ignoreQuizId }: ExamCalendarProps) {
  const today = examToday();
  const chosen = /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '2000' ? value : '';
  const [month, setMonth] = useState((chosen || today).slice(0, 7));
  useEffect(() => {
    if (chosen) setMonth(chosen.slice(0, 7));
  }, [chosen]);

  const days = useMemo(() => monthDays(month), [month]);
  const query = useExamCalendar(days[0], days[days.length - 1]);
  const byDay = useMemo(() => byDate((query.data?.items ?? []).filter((e) => e.quizId !== ignoreQuizId)), [query.data, ignoreQuizId]);
  const entries = query.data?.entries ?? [];

  // Typed numbers settle first, so the rooms are not checked on every key press.
  const settledMinutes = useDebouncedValue(durationMinutes, 500);
  const settledStudents = useDebouncedValue(studentCount, 500);
  const plan = useExamPlan({ date: chosen, time, durationMinutes: settledMinutes, studentCount: settledStudents, batchIds, ignoreQuizId });
  const missing = [
    batchIds.length === 0 && 'the subject and batch',
    !(durationMinutes > 0) && 'the duration',
    !(studentCount > 0) && 'the number of students',
    !/^\d{2}:\d{2}/.test(time) && 'the time',
  ].filter((m): m is string => !!m);
  const settling = settledMinutes !== durationMinutes || settledStudents !== studentCount;
  const currentPlan = missing.length === 0 && !settling ? plan.data : undefined;

  const ready = query.isSuccess;
  const total = [...byDay.values()].reduce((n, list) => n + list.length, 0);
  const freeDays = days.filter((d) => dayState(d, byDay.get(d) ?? [], [], today, entries) === 'FREE').length;

  return (
    <section aria-label="Exam calendar" className="flex flex-col gap-3 border-t border-border pt-4" data-testid="exam-calendar">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div>
          <h3 className="text-base font-semibold text-text">Exam calendar</h3>
          <p className="text-xs text-text-muted">Exams of all faculty. Click a date to choose it.</p>
        </div>
        <MonthNav month={month} today={today} onChange={setMonth} />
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
                const state = dayState(date, exams, batchIds, today, entries);
                const tone = dayTone(state, date, entries);
                const past = state === 'PAST';
                const holiday = holidayOn(entries, date);
                const period = periodOn(entries, date);
                const note = holiday ? holiday.title : period?.title;
                const spoken = !ready
                  ? 'loading'
                  : [
                      exams.length ? examCount(exams.length) : 'no exams',
                      state === 'CLASH' && 'your batch has an exam',
                      holiday && `holiday, ${holiday.title}`,
                      !holiday && period?.title,
                      past && 'past',
                    ]
                      .filter(Boolean)
                      .join(', ');
                return (
                  <button
                    key={date}
                    type="button"
                    disabled={past || state === 'HOLIDAY'}
                    title={ready ? note : undefined}
                    aria-pressed={date === chosen}
                    aria-label={`${longDay(date)}: ${spoken}`}
                    data-state={ready ? state : 'LOADING'}
                    data-tone={ready ? tone : undefined}
                    onClick={() => onSelect(date)}
                    className={cn(
                      'flex h-12 min-w-0 flex-col items-center justify-center rounded-md border px-0.5 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:h-14',
                      // Never coloured as free before the answer is in.
                      ready || past ? cn(CELL[tone], HOVER[tone]) : 'animate-pulse border-transparent bg-neutral-100 text-text-muted',
                      date === chosen && 'ring-2 ring-primary-800 ring-offset-1',
                    )}
                  >
                    <span className={cn('text-sm tabular-nums', date === today ? 'font-bold underline underline-offset-2' : 'font-semibold')}>
                      {Number(date.slice(8))}
                    </span>
                    {ready && exams.length > 0 && state !== 'HOLIDAY' && (
                      <span className="flex items-center gap-0.5 text-2xs leading-tight">
                        {state === 'CLASH' && <AlertTriangle size={10} className="shrink-0" aria-hidden="true" />}
                        {exams.length}
                        <span className="hidden sm:inline">{exams.length === 1 ? 'exam' : 'exams'}</span>
                      </span>
                    )}
                    {ready && note && (state === 'HOLIDAY' || exams.length === 0) && (
                      <span className="hidden w-full truncate text-2xs leading-tight sm:block">{note}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <Legend
            items={LEGEND.filter((l) => (l.state !== 'CLASH' || batchIds.length > 0) && (l.state !== 'HOLIDAY' || entries.some((e) => e.kind === 'HOLIDAY')) && (l.state !== 'PERIOD' || entries.some((e) => e.kind === 'EXAM_PERIOD'))).map(
              (l) => (l.state === 'BUSY' && batchIds.length === 0 ? { ...l, label: 'Exams planned' } : l),
            )}
          />
          <EntryLines entries={entries} />
          {ready && (
            <p className="text-xs text-text-muted" data-testid="calendar-summary">
              {monthLabel(month)}: {examCount(total)} planned or waiting
              {days[days.length - 1] >= today && ` · ${freeDays} day${freeDays === 1 ? '' : 's'} left with no exams`}
              {batchIds.length === 0 && '. Choose a subject and batch above to see when your students already have an exam.'}
            </p>
          )}

          {chosen && chosen.slice(0, 7) === month && ready && (
            <ChosenDay
              date={chosen}
              past={chosen < today}
              holiday={holidayOn(entries, chosen)}
              exams={byDay.get(chosen) ?? []}
              batchIds={batchIds}
              time={time}
              durationMinutes={durationMinutes}
              plan={currentPlan}
              studentCount={studentCount}
            />
          )}
          <BestDates
            plan={currentPlan}
            missing={missing}
            loading={plan.isPending || settling}
            failed={plan.isError && !plan.isFetching}
            onRetry={() => plan.refetch()}
            onSelect={onSelect}
          />
        </>
      )}
    </section>
  );
}

function ChosenDay({
  date,
  past,
  holiday,
  exams,
  batchIds,
  time,
  durationMinutes,
  plan,
  studentCount,
}: {
  date: string;
  past: boolean;
  holiday?: CalendarEntry;
  exams: CalendarExam[];
  batchIds: string[];
  time: string;
  durationMinutes: number;
  plan?: ExamPlan;
  studentCount: number;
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
      {holiday && (
        <Alert color="danger" title={`This date is a holiday: ${holiday.title}`}>
          No exam can be planned on a holiday. Choose another date.
        </Alert>
      )}
      {clashes.length > 0 && !holiday && (
        <Alert
          color={overlapping.length ? 'danger' : 'warning'}
          title={overlapping.length ? 'Your batch has another exam at this time' : 'Your batch already has an exam on this date'}
        >
          {(overlapping.length ? overlapping : clashes).map((e) => `${e.subjectCode}, ${timeLabel(e)}`).join('; ')}.{' '}
          {overlapping.length ? 'Choose another time or date.' : 'You can still choose it at a different time.'}
        </Alert>
      )}
      {plan && !holiday && !past && <SlotNotes plan={plan} studentCount={studentCount} />}
      {/* The ones that matter to this quiz first. */}
      {exams.length > 0 && <ExamList exams={[...clashes, ...exams.filter((e) => !clashIds.has(e.quizId))]} yourBatch={clashIds} />}
    </div>
  );
}
