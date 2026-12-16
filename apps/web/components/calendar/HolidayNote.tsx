'use client';

import { Alert } from '@/components/ui';
import { holidayOn } from '@/lib/exam-calendar';
import { useExamCalendar } from '@/lib/queries/useExamCalendar';

/** Under a date field: says so when the chosen date is a holiday (the server refuses it). Nothing otherwise. */
export function HolidayNote({ date, children }: { date: string | null | undefined; children?: string }) {
  const day = (date ?? '').slice(0, 10);
  const valid = /^[2-9]\d{3}-\d{2}-\d{2}$/.test(day);
  const query = useExamCalendar(day, day, valid);
  const holiday = valid ? holidayOn(query.data?.entries ?? [], day) : undefined;
  if (!holiday) return null;
  return (
    <Alert color="danger" title={`This date is a holiday: ${holiday.title}`}>
      {children ?? 'No exam can be planned on a holiday. Choose another date.'}
    </Alert>
  );
}
