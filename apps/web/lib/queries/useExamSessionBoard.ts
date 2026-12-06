'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { ExamSessionBoard, ExamSessionBoardTab } from './types';

export interface ExamSessionBoardParams {
  tab: ExamSessionBoardTab;
  q?: string;
  status?: string;
  subjectId?: string;
  range?: 'week' | 'month';
  cursor?: string;
  limit?: number;
}

/**
 * GET /exam-sessions/board — summary counts, one tab of enriched session rows and the subject filter options for the
 * Exam Sessions list page. Same scoping as GET /exam-sessions (admin: all; faculty: their own).
 */
export function useExamSessionBoard(params: ExamSessionBoardParams) {
  const query: Record<string, string | undefined> = {
    tab: params.tab,
    q: params.q || undefined,
    status: params.status || undefined,
    subjectId: params.subjectId || undefined,
    range: params.range,
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
  };
  return useQuery({
    queryKey: queryKeys.examSessionBoard(query),
    queryFn: () => apiFetch<ExamSessionBoard>('/exam-sessions/board', { query }),
    enabled: hasStoredSession(),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
}
