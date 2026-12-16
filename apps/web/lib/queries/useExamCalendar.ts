'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { CalendarExam } from './types';

/** GET /exam-sessions/calendar — every faculty's exams between two dates ("YYYY-MM-DD", both included). */
export function useExamCalendar(from: string, to: string) {
  return useQuery({
    queryKey: queryKeys.examCalendar({ from, to }),
    queryFn: () => apiFetch<{ items: CalendarExam[] }>('/exam-sessions/calendar', { query: { from, to } }),
    enabled: hasStoredSession(),
    staleTime: 10_000,
  });
}
