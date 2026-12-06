'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { ExamSessionLive } from './types';

/**
 * GET /exam-sessions/{id}/live — per-room attendance counts, invigilators and incidents for the exam-day monitor.
 * Keyed under the session's detail key (start/complete refresh it); polls while the exam is running.
 */
export function useExamSessionLive(id: string | undefined, { enabled = true, poll = false }: { enabled?: boolean; poll?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.examSessionLive(id ?? ''),
    queryFn: () => apiFetch<ExamSessionLive>(`/exam-sessions/${id}/live`),
    enabled: hasStoredSession() && !!id && enabled,
    staleTime: 5_000,
    refetchInterval: poll ? 15_000 : false,
  });
}
