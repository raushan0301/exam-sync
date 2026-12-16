'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { ExamPlan } from './types';

export interface ExamPlanParams {
  /** "YYYY-MM-DD", or "" when none is chosen yet. */
  date: string;
  /** "HH:MM" */
  time: string;
  durationMinutes: number;
  studentCount: number;
  batchIds: string[];
  ignoreQuizId?: string;
}

/** GET /exam-planning — free rooms, busy weeks and the best dates. Asks only once time, length, students and batch are known. */
export function useExamPlan(p: ExamPlanParams) {
  const query = {
    date: p.date || undefined,
    time: p.time.slice(0, 5),
    duration_minutes: String(p.durationMinutes),
    student_count: String(p.studentCount),
    batch_ids: [...p.batchIds].sort().join(','),
    ignore_quiz_id: p.ignoreQuizId,
  };
  const complete = /^\d{2}:\d{2}/.test(p.time) && p.durationMinutes > 0 && p.studentCount > 0 && p.batchIds.length > 0;
  return useQuery({
    queryKey: queryKeys.examPlan(query),
    queryFn: () => apiFetch<ExamPlan>('/exam-planning', { query }),
    enabled: hasStoredSession() && complete,
    staleTime: 10_000,
  });
}
