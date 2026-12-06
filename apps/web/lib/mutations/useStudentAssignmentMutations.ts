'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { queryKeys } from '../queries/queryKeys';
import type { AddRosterEntriesResult, AssignStudentsResult, DetainReason, RosterEntry } from '../queries/types';

/**
 * POST /exam-sessions/{id}/assign-students — ADMIN only, no body. Despite
 * the `202` status, the backend runs this synchronously-but-chunked
 * (verified against student-assignment.service.ts's own header comment) —
 * the response already carries the final job status/counts, so this is
 * modeled as a plain one-shot mutation with no polling.
 */
export function useAssignStudents(examSessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<AssignStudentsResult>(`/exam-sessions/${examSessionId}/assign-students`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.examSession(examSessionId) });
      queryClient.invalidateQueries({ queryKey: ['exam-sessions', 'roster', examSessionId] });
      queryClient.invalidateQueries({ queryKey: ['exam-sessions', 'list'] });
    },
  });
}

/** POST /exam-sessions/{id}/roster/{studentId} — ADMIN only. Manual add (late/waitlist, EC-015). */
export function useAddRosterEntry(examSessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ studentId, quiz_id }: { studentId: string; quiz_id: string }) =>
      apiFetch<RosterEntry>(`/exam-sessions/${examSessionId}/roster/${studentId}`, {
        method: 'POST',
        body: { quiz_id },
      }),
    onSuccess: () => invalidateAfterRosterChange(queryClient, examSessionId),
  });
}

/** POST /exam-sessions/{id}/roster — FACULTY. Add many students to one quiz; ones that can't be added come back as skipped. */
export function useAddRosterEntries(examSessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { quiz_id: string; student_ids: string[] }) =>
      apiFetch<AddRosterEntriesResult>(`/exam-sessions/${examSessionId}/roster`, { method: 'POST', body: input }),
    onSuccess: () => invalidateAfterRosterChange(queryClient, examSessionId),
  });
}

/** DELETE /exam-sessions/{id}/roster/{studentId} — ADMIN only. `reason` required, non-empty (EC-016). */
export function useRemoveRosterEntry(examSessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ studentId, quiz_id, reason }: { studentId: string; quiz_id: string; reason: string }) =>
      apiFetch<RosterEntry>(`/exam-sessions/${examSessionId}/roster/${studentId}`, {
        method: 'DELETE',
        body: { quiz_id, reason },
      }),
    onSuccess: () => invalidateAfterRosterChange(queryClient, examSessionId),
  });
}

export interface RosterEntryRef {
  student_id: string;
  quiz_id: string;
}

export interface DetainResult {
  changed: number;
  /** Seating generated earlier (not finalized) was cleared and must be generated again. */
  seatingReset: boolean;
}

/**
 * Who sits changed: the roster, the session's room shares (an add can take a free seat in a room) and any seating that
 * was generated but not finalized (the server clears it) must all be read again.
 */
function invalidateAfterRosterChange(queryClient: ReturnType<typeof useQueryClient>, examSessionId: string) {
  queryClient.invalidateQueries({ queryKey: ['exam-sessions', 'roster', examSessionId] });
  queryClient.invalidateQueries({ queryKey: queryKeys.examSession(examSessionId) });
  queryClient.invalidateQueries({ queryKey: ['seating-plans'] });
}

/** POST /exam-sessions/{id}/roster/detain — not permitted to sit, with a reason (OTHER needs a note). */
export function useDetainStudents(examSessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { entries: RosterEntryRef[]; reason: DetainReason; note?: string }) =>
      apiFetch<DetainResult>(`/exam-sessions/${examSessionId}/roster/detain`, { method: 'POST', body: input }),
    onSuccess: () => invalidateAfterRosterChange(queryClient, examSessionId),
  });
}

/** POST /exam-sessions/{id}/roster/allow — lift a detain so the students may sit again. */
export function useAllowStudents(examSessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { entries: RosterEntryRef[] }) =>
      apiFetch<DetainResult>(`/exam-sessions/${examSessionId}/roster/allow`, { method: 'POST', body: input }),
    onSuccess: () => invalidateAfterRosterChange(queryClient, examSessionId),
  });
}
