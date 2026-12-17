'use client';

import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/components/ui';
import { EXAM_TYPES } from '@/components/quiz/exam-types';
import { shiftMonth, type DayTone } from '@/lib/exam-calendar';
import { formatTime, formatTimeRange } from '@/lib/format-time';
import type { CalendarEntry, CalendarExam } from '@/lib/queries/types';

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Day colours, the same wherever the calendar is shown. */
export const CELL: Record<DayTone, string> = {
  PAST: 'border-transparent bg-neutral-100 text-text-subtle',
  HOLIDAY: 'border-border-strong bg-neutral-200 text-text',
  // Solid, so it is never mistaken for the soft red of an exam period.
  CLASH: 'border-danger-text bg-danger-text text-white',
  PERIOD: 'border-danger-border bg-danger-bg text-danger-text',
  BUSY: 'border-warning-border bg-warning-bg text-warning-text',
  FREE: 'border-success-border bg-success-bg text-success-text',
};

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const format = (iso: string, options: Intl.DateTimeFormatOptions) => asDate(iso).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
/** "Sunday, 20 December 2026" */
export const longDay = (iso: string) => format(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
/** "Sun, 20 Dec" */
export const shortDay = (iso: string) => format(iso, { weekday: 'short', day: 'numeric', month: 'short' });
/** "December 2026" from "2026-12" */
export const monthLabel = (month: string) => format(`${month}-01`, { month: 'long', year: 'numeric' });
export const examCount = (n: number) => `${n} exam${n === 1 ? '' : 's'}`;
export const timeLabel = (e: CalendarExam) =>
  !e.startTime ? 'Time not set' : e.endTime ? formatTimeRange(e.startTime, e.endTime) : formatTime(e.startTime);
export const examTypeLabel = (type: string | null) => (type ? (EXAM_TYPES.find((t) => t.value === type)?.label ?? type) : '');
/** "25 Dec 2026" or "25 Dec – 3 Jan 2027" */
export function entryDates(e: CalendarEntry): string {
  const end = format(e.endDate, { day: 'numeric', month: 'short', year: 'numeric' });
  return e.startDate === e.endDate ? end : `${format(e.startDate, { day: 'numeric', month: 'short' })} – ${end}`;
}

export function MonthNav({ month, today, onChange }: { month: string; today: string; onChange: (month: string) => void }) {
  const thisMonth = today.slice(0, 7);
  return (
    <div className="flex items-center gap-1 print:hidden">
      {month !== thisMonth && (
        <button
          type="button"
          onClick={() => onChange(thisMonth)}
          className="h-9 rounded-md px-2.5 text-sm font-medium text-primary-800 hover:bg-neutral-100"
        >
          This month
        </button>
      )}
      <MonthButton label="Previous month" onClick={() => onChange(shiftMonth(month, -1))}>
        <ChevronLeft size={18} aria-hidden="true" />
      </MonthButton>
      <span className="w-36 text-center text-sm font-semibold text-text" aria-live="polite">
        {monthLabel(month)}
      </span>
      <MonthButton label="Next month" onClick={() => onChange(shiftMonth(month, 1))}>
        <ChevronRight size={18} aria-hidden="true" />
      </MonthButton>
    </div>
  );
}

function MonthButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-md border border-border-strong bg-surface text-text hover:bg-neutral-100"
    >
      {children}
    </button>
  );
}

export function Legend({ items }: { items: { state: DayTone; label: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-text-muted" aria-label="What the colours mean">
      {items.map((l) => (
        <li key={l.state} className="flex items-center gap-1.5">
          <span className={cn('h-3.5 w-3.5 rounded-sm border', CELL[l.state])} aria-hidden="true" />
          {l.label}
        </li>
      ))}
    </ul>
  );
}

/** "25 Dec – 1 Jan 2027 · Diwali break · no exams" lines for the holidays and exam periods of a month. */
export function EntryLines({ entries }: { entries: CalendarEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 text-xs" aria-label="Holidays and exam periods this month">
      {entries.map((e) => (
        <li key={e.id} className="text-text-muted">
          <span className="tabular-nums">{entryDates(e)}</span> · <span className={cn('font-semibold', e.kind === 'EXAM_PERIOD' ? 'text-danger-text' : 'text-text')}>{e.title}</span> ·{' '}
          {e.kind === 'HOLIDAY' ? 'holiday, no exams' : 'exam period'}
        </li>
      ))}
    </ul>
  );
}

/** A day's exams: subject, batch, teacher, time and whether it is approved yet. */
export function ExamList({ exams, yourBatch, narrow }: { exams: CalendarExam[]; yourBatch?: Set<string>; narrow?: boolean }) {
  return (
    <ul className="divide-y divide-border">
      {exams.map((e) => (
        <li key={e.quizId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5 text-sm" data-testid="calendar-exam">
          <div className="min-w-0">
            <p className="text-text">
              <span className="font-mono text-xs font-medium">{e.subjectCode}</span> <span className="font-semibold">{e.subjectName}</span>
              {e.quizType && <span className="text-text-muted"> · {examTypeLabel(e.quizType)}</span>}
            </p>
            <p className="text-xs text-text-muted">
              Batch {e.batches.map((b) => b.label).join(', ') || '—'} · {e.mine ? 'You' : e.facultyName}
            </p>
          </div>
          <p className={cn('text-xs', narrow ? 'w-full' : 'sm:text-right')}>
            <span className="block tabular-nums text-text">{timeLabel(e)}</span>
            <span className={yourBatch?.has(e.quizId) ? 'font-medium text-danger-text' : 'text-text-muted'}>
              {yourBatch?.has(e.quizId) ? 'Your batch · ' : ''}
              {e.state === 'WAITING' ? 'Waiting for approval' : 'Planned'}
            </span>
          </p>
        </li>
      ))}
    </ul>
  );
}
