'use client';

import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { ConfirmationDialog, ErrorState, IconButton, SkeletonText } from '@/components/ui';
import { Box, Chip } from '@/components/admin/AdminBits';
import { mapError } from '@/lib/error-mapping';
import { useDeleteCalendarEntry } from '@/lib/mutations/useCalendarEntryMutations';
import { useCalendarEntries } from '@/lib/queries/useExamCalendar';
import type { CalendarEntry } from '@/lib/queries/types';
import { entryDates } from './calendar-parts';

/** The admin's list of holidays and exam periods: coming ones first, past ones behind a button. */
export function CalendarEntriesCard({ today, onEdit }: { today: string; onEdit: (entry: CalendarEntry) => void }) {
  const query = useCalendarEntries();
  const remove = useDeleteCalendarEntry();
  const [removing, setRemoving] = useState<CalendarEntry | null>(null);
  const [showPast, setShowPast] = useState(false);
  const all = query.data ?? [];
  const past = all.filter((e) => e.endDate < today).reverse();
  const coming = all.filter((e) => e.endDate >= today);
  const rows = showPast ? [...coming, ...past] : coming;

  return (
    <Box className="p-5 print:hidden" testId="calendar-entries">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-text">Holidays and exam periods</h2>
          <p className="text-sm text-text-muted">Faculty can&apos;t plan an exam on a holiday. Exam periods are only shown.</p>
        </div>
        {past.length > 0 && (
          <button type="button" className="text-sm font-medium text-primary-800 hover:underline" onClick={() => setShowPast(!showPast)}>
            {showPast ? 'Hide past' : `Show past (${past.length})`}
          </button>
        )}
      </div>
      <div className="mt-3">
        {query.isPending ? (
          <SkeletonText lines={3} />
        ) : query.isError ? (
          <ErrorState
            title="Couldn't load the holidays"
            description={mapError(query.error).description}
            onRetry={() => query.refetch()}
            retrying={query.isFetching}
          />
        ) : rows.length === 0 ? (
          <p className="text-sm text-text-muted">None coming up. Add Diwali break, MST or EST so faculty see them before they choose a date.</p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-text">
                    <span className="break-words">{e.title}</span>
                    <Chip tone={e.kind === 'HOLIDAY' ? 'neutral' : 'info'}>{e.kind === 'HOLIDAY' ? 'Holiday' : 'Exam period'}</Chip>
                  </p>
                  <p className="text-sm tabular-nums text-text-muted">{entryDates(e)}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <IconButton icon={<Pencil size={16} />} aria-label={`Edit ${e.title}`} onClick={() => onEdit(e)} />
                  <IconButton
                    icon={<Trash2 size={16} />}
                    aria-label={`Remove ${e.title}`}
                    onClick={() => {
                      remove.reset();
                      setRemoving(e);
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {removing && (
        <ConfirmationDialog
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          title={`Remove ${removing.title}?`}
          description={
            removing.kind === 'HOLIDAY'
              ? `${entryDates(removing)} will be open for exams again.`
              : `${entryDates(removing)} will no longer be marked on the calendar. Exams don't change.`
          }
          confirmLabel="Remove"
          destructive
          loading={remove.isPending}
          error={remove.isError ? mapError(remove.error).description : null}
          onConfirm={() => remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
        />
      )}
    </Box>
  );
}
