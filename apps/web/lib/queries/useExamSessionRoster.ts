'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { QuizStudentAssignmentStatus, RosterCandidates, RosterPage, RosterView } from './types';

export interface UseExamSessionRosterParams {
  status?: QuizStudentAssignmentStatus;
  /** true = only detained students, false = only students who sit. */
  detained?: boolean;
  /** Chip filter: all (not removed) / active / detained / removed. */
  view?: RosterView;
  /** Name or roll number contains. */
  q?: string;
  cursor?: string;
  limit?: number;
}

/** GET /exam-sessions/{id}/roster — ADMIN, FACULTY. Paginated, status-filterable. */
export function useExamSessionRoster(examSessionId: string | undefined, params: UseExamSessionRosterParams = {}) {
  const query: Record<string, string | undefined> = {
    status: params.status,
    detained: params.detained === undefined ? undefined : String(params.detained),
    view: params.view,
    q: params.q?.trim() || undefined,
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
  };

  return useQuery({
    queryKey: queryKeys.examSessionRoster(examSessionId ?? '', query),
    queryFn: () => apiFetch<RosterPage>(`/exam-sessions/${examSessionId}/roster`, { query }),
    enabled: hasStoredSession() && !!examSessionId,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });
}

/** GET /exam-sessions/{id}/roster/candidates?quiz_id= — FACULTY. Eligible students for one attached quiz, by section. */
export function useRosterCandidates(examSessionId: string, quizId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.examSessionRosterCandidates(examSessionId, quizId ?? ''),
    queryFn: () => apiFetch<RosterCandidates>(`/exam-sessions/${examSessionId}/roster/candidates`, { query: { quiz_id: quizId } }),
    enabled: hasStoredSession() && !!quizId,
    staleTime: 10_000,
  });
}
