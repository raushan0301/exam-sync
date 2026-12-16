'use client';

import { CheckCircle2 } from 'lucide-react';
import { Alert, Button } from '@/components/ui';
import { examCount, shortDay } from '@/components/calendar/calendar-parts';
import type { ExamPlan } from '@/lib/queries/types';

const rooms = (n: number) => `${n} room${n === 1 ? '' : 's'}`;
const seats = (n: number) => `${n} seat${n === 1 ? '' : 's'}`;

/** Whether the chosen date and time still has rooms for everyone, and whether the batch's week is already busy. */
export function SlotNotes({ plan, studentCount }: { plan: ExamPlan; studentCount: number }) {
  const { slot, busyWeeks } = plan;
  return (
    <>
      {busyWeeks.map((w) => (
        <Alert key={w.batchId} color="warning" title={`Batch ${w.label} already has ${examCount(w.exams.length)} in this week`}>
          {w.exams.map((e) => `${e.subjectCode} on ${shortDay(e.date)}`).join('; ')}. You can still choose this date.
        </Alert>
      ))}
      {slot?.enough === 'YES' && (
        <p className="flex items-start gap-2 text-sm text-text" data-testid="free-rooms">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success-text" aria-hidden="true" />
          {rooms(slot.freeRooms)} free at this time with {seats(slot.freeSeats)}, enough for your {studentCount} students.
        </p>
      )}
      {slot?.enough === 'SHARED_ONLY' && (
        <Alert color="warning" title="You may have to share a room at this time">
          {rooms(slot.freeRooms)} free with {seats(slot.freeSeats)} for your {studentCount} students. {rooms(slot.sharedRooms)} used by another
          exam still {slot.sharedRooms === 1 ? 'has' : 'have'} {seats(slot.sharedSeats)}, but the other teacher may have to agree.
        </Alert>
      )}
      {slot?.enough === 'NO' && (
        <Alert color="danger" title="Not enough seats at this time">
          Only {seats(slot.freeSeats + slot.sharedSeats)} left for your {studentCount} students. Choose another date or time.
        </Alert>
      )}
    </>
  );
}

/** Up to three dates with no exam for the batch and enough free rooms; one click chooses it. */
export function BestDates({
  plan,
  missing,
  loading,
  failed,
  onRetry,
  onSelect,
}: {
  plan?: ExamPlan;
  /** What the form still needs before dates can be suggested. */
  missing: string[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onSelect: (date: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3" data-testid="best-dates">
      <div>
        <h4 className="text-sm font-semibold text-text">Best dates for your batch</h4>
        <p className="text-xs text-text-muted">No exam for your batch that day and enough free rooms at your time. Sundays and holidays are left out.</p>
      </div>
      {missing.length > 0 ? (
        <p className="text-sm text-text-muted">Fill in {list(missing)} to see them.</p>
      ) : failed ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-text-muted">
          Couldn&apos;t check the rooms.
          <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : loading || !plan ? (
        <p className="text-sm text-text-muted" role="status">
          Checking dates and rooms…
        </p>
      ) : plan.bestDates.length === 0 ? (
        <p className="text-sm text-text-muted">No date near this one has enough free rooms. Try another time, or a date further away.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-3">
          {plan.bestDates.map((d) => (
            <li key={d.date}>
              <button
                type="button"
                onClick={() => onSelect(d.date)}
                className="flex h-full w-full flex-col gap-0.5 rounded-md border border-border-strong bg-surface px-3 py-2.5 text-left hover:border-primary-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                <span className="text-sm font-semibold text-text">{shortDay(d.date)}</span>
                <span className="text-xs text-text-muted">
                  {rooms(d.freeRooms)} free, {seats(d.freeSeats)}
                </span>
                <span className="text-xs text-text-muted">
                  {d.weekExams > 0 ? `Batch has ${examCount(d.weekExams)} that week` : 'Batch has no exam that week'}
                </span>
                {d.period && <span className="text-xs font-medium text-text">During {d.period}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
