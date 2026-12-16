'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { CalendarEntry, CalendarExam } from './types';

/**
 * GET /exam-sessions/calendar — every faculty's exams between two dates ("YYYY-MM-DD", both included, at most 184 days)
 * and the holidays and exam periods touching them.
 */
export function useExamCalendar(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.examCalendar({ from, to }),
    queryFn: () => apiFetch<{ items: CalendarExam[]; entries?: CalendarEntry[] }>('/exam-sessions/calendar', { query: { from, to } }),
    enabled: hasStoredSession() && enabled,
    staleTime: 10_000,
  });
}

/** GET /calendar-entries — every holiday and exam period, earliest first. */
export function useCalendarEntries() {
  return useQuery({
    queryKey: queryKeys.calendarEntries,
    queryFn: () => apiFetch<CalendarEntry[]>('/calendar-entries'),
    enabled: hasStoredSession(),
    staleTime: 10_000,
  });
}
