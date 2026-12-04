'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { StudentScheduleEntry } from './types';

/** GET /me/exam-schedule — the logged-in student's own exams (self-scoped, STUDENT only). */
export function useMyExamSchedule() {
  return useQuery({
    queryKey: queryKeys.myExamSchedule(),
    queryFn: () => apiFetch<StudentScheduleEntry[]>('/me/exam-schedule'),
    enabled: hasStoredSession(),
    staleTime: 30_000,
  });
}
