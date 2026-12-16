'use client';

import { useState, type FormEvent } from 'react';
import { Alert, Button, DateInput, Input, Modal, Radio } from '@/components/ui';
import { mapError } from '@/lib/error-mapping';
import { useSaveCalendarEntry } from '@/lib/mutations/useCalendarEntryMutations';
import { useExamCalendar } from '@/lib/queries/useExamCalendar';
import type { CalendarEntry } from '@/lib/queries/types';
import { examCount } from './calendar-parts';

const FORM_ID = 'calendar-entry-form';
const DAY = /^[2-9]\d{3}-\d{2}-\d{2}$/;
/** Same limit as the API (MAX_ENTRY_DAYS). */
const MAX_DAYS = 184;
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1;

/** Add or change one holiday / exam period. Says how many exams already sit on a new holiday before it is saved. */
export function CalendarEntryModal({ entry, onClose }: { entry: CalendarEntry | null; onClose: () => void }) {
  const [title, setTitle] = useState(entry?.title ?? '');
  const [kind, setKind] = useState<CalendarEntry['kind']>(entry?.kind ?? 'HOLIDAY');
  const [from, setFrom] = useState(entry?.startDate ?? '');
  const [to, setTo] = useState(entry?.endDate ?? '');
  const [tried, setTried] = useState(false);
  const save = useSaveCalendarEntry();

  const last = to || from; // one-day holiday: the last day may be left empty
  const span = DAY.test(from) && DAY.test(last) ? daysBetween(from, last) : 0;
  const errors = {
    title: title.trim() ? undefined : 'Enter a name.',
    from: DAY.test(from) ? undefined : 'Choose the first day.',
    to: !DAY.test(from) ? undefined : span < 1 ? 'The last day cannot be before the first day.' : span > MAX_DAYS ? `At most ${MAX_DAYS} days. Check the year.` : undefined,
  };
  const datesOk = !errors.from && !errors.to;
  const existing = useExamCalendar(from, last, kind === 'HOLIDAY' && datesOk);
  const onThoseDays = kind === 'HOLIDAY' && datesOk ? (existing.data?.items.length ?? 0) : 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (errors.title || !datesOk) return;
    save.mutate({ id: entry?.id, title: title.trim(), kind, start_date: from, end_date: last }, { onSuccess: onClose });
  }

  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={entry ? `Edit ${entry.title}` : 'Add holiday or exam period'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} loading={save.isPending}>
            {entry ? 'Save changes' : 'Add to calendar'}
          </Button>
        </>
      }
    >
      <form id={FORM_ID} noValidate className="flex flex-col gap-4" onSubmit={submit}>
        {save.isError && (
          <Alert color="danger" title="Couldn't save">
            {mapError(save.error).description}
          </Alert>
        )}
        <Input
          label="Name"
          required
          maxLength={80}
          placeholder="Diwali break, MST, EST…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          error={tried ? errors.title : undefined}
        />
        <fieldset className="flex flex-col">
          <legend className="mb-1 text-sm font-medium text-text">Type</legend>
          <Radio
            name="entry-kind"
            label="Holiday or break: no exams can be planned"
            checked={kind === 'HOLIDAY'}
            onChange={() => setKind('HOLIDAY')}
          />
          <Radio
            name="entry-kind"
            label="Exam period (MST, EST): shown only"
            checked={kind === 'EXAM_PERIOD'}
            onChange={() => setKind('EXAM_PERIOD')}
          />
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <DateInput label="First day" required value={from} onChange={(e) => setFrom(e.target.value)} error={tried ? errors.from : undefined} />
          <DateInput
            label="Last day"
            min={from || undefined}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            error={tried || span !== 0 ? errors.to : undefined}
          />
        </div>
        <p className="-mt-2 text-xs text-text-muted">For a single day, leave the last day empty.</p>
        {onThoseDays > 0 && (
          <Alert color="warning" title={`${examCount(onThoseDays)} already on these dates`}>
            They will not be moved or cancelled. They show in red on the calendar so the faculty can be asked to change the date.
          </Alert>
        )}
      </form>
    </Modal>
  );
}
