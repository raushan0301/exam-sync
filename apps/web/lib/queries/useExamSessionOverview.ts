'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { ExamSessionOverview } from './types';

/**
 * GET /exam-sessions/{id}/overview — roster/incident counts, per-room seating status and recent activity for the
 * session detail page. Keyed under the session's own detail key, so every mutation that refreshes the session also
 * refreshes this.
 */
export function useExamSessionOverview(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.examSessionOverview(id ?? ''),
    queryFn: () => apiFetch<ExamSessionOverview>(`/exam-sessions/${id}/overview`),
    enabled: hasStoredSession() && !!id,
    staleTime: 10_000,
  });
}
