'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { queryKeys } from '../queries/queryKeys';
import type { CalendarEntry } from '../queries/types';

export interface SaveCalendarEntryInput {
  /** Present when changing an existing entry. */
  id?: string;
  title: string;
  kind: CalendarEntry['kind'];
  start_date: string;
  end_date: string;
}

function useRefreshCalendar() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.calendarEntries }),
      queryClient.invalidateQueries({ queryKey: ['exam-sessions', 'calendar'] }),
    ]);
}

/** POST /calendar-entries or PUT /calendar-entries/{id} — ADMIN only. */
export function useSaveCalendarEntry() {
  const refresh = useRefreshCalendar();
  return useMutation({
    mutationFn: ({ id, ...body }: SaveCalendarEntryInput) =>
      apiFetch<CalendarEntry>(id ? `/calendar-entries/${id}` : '/calendar-entries', { method: id ? 'PUT' : 'POST', body }),
    onSuccess: refresh,
  });
}

/** DELETE /calendar-entries/{id} — ADMIN only. */
export function useDeleteCalendarEntry() {
  const refresh = useRefreshCalendar();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/calendar-entries/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
}
