'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { queryKeys } from '../queries/queryKeys';
import type { Quiz } from '../queries/types';

export interface CreateQuizInput {
  title: string;
  subject_id: string;
  batch_ids: string[];
  academic_year: string;
  semester: number;
  duration_minutes?: number;
  student_count: number;
  instructions?: string;
  quiz_type?: string;
  preferred_date: string;
  preferred_time: string;
}

export type UpdateQuizInput = Partial<CreateQuizInput>;

/** POST /quizzes — FACULTY only. */
export function useCreateQuiz() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateQuizInput) => apiFetch<Quiz>('/quizzes', { method: 'POST', body: input }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'status-counts'] });
    },
  });
}

/**
 * PATCH /quizzes/{id} — requires the caller's last-known `version` sent
 * as the `If-Match` header (BR-051's optimistic lock); a mismatch 409s.
 */
export function useUpdateQuiz(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, version }: { input: UpdateQuizInput; version: number }) =>
      apiFetch<Quiz>(`/quizzes/${id}`, {
        method: 'PATCH',
        body: input,
        headers: { 'If-Match': String(version) },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'status-counts'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.quiz(id) });
    },
  });
}

/** POST /quizzes/{id}/submit — FACULTY owner only. Surfaces the real 422 completeness message. */
export function useSubmitQuiz(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<Quiz>(`/quizzes/${id}/submit`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'status-counts'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.quiz(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.quizApprovalHistory(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.navCounts });
    },
  });
}

/** POST /quizzes/{id}/move-to-history | restore-from-history — FACULTY owner, REJECTED quizzes only. */
export function useMoveQuizHistory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, toHistory }: { id: string; toHistory: boolean }) =>
      apiFetch<Quiz>(`/quizzes/${id}/${toHistory ? 'move-to-history' : 'restore-from-history'}`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quizzes'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.navCounts });
    },
  });
}

/** POST /quizzes/{id}/approve — ADMIN only, requires `If-Match: version` (EC-047). */
export function useApproveQuiz(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ version, roomNote }: { version: number; roomNote?: string }) =>
      apiFetch<Quiz>(`/quizzes/${id}/approve`, {
        method: 'POST',
        headers: { 'If-Match': String(version) },
        body: roomNote?.trim() ? { room_note: roomNote.trim() } : undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'status-counts'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.quiz(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.quizApprovalHistory(id) });
    },
  });
}

/** POST /quizzes/{id}/reject — ADMIN only. `reason` is enforced server-side as a 422 (BR-012). */
export function useRejectQuiz(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reason, roomNote }: { reason: string; roomNote?: string }) =>
      apiFetch<Quiz>(`/quizzes/${id}/reject`, {
        method: 'POST',
        body: { reason, ...(roomNote?.trim() ? { room_note: roomNote.trim() } : {}) },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['quizzes', 'status-counts'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.quiz(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.quizApprovalHistory(id) });
    },
  });
}

export interface RequestQuizRoomsInput {
  room_ids: string[];
  backup_room_id?: string;
  strategy?: string;
  /** Hold the backup room's seats too once approved. */
  backup_locked?: boolean;
  /** ADMIN only — a short note explaining an adjustment, shown back to the faculty. Ignored server-side when the caller is FACULTY. */
  admin_note?: string;
}

/** POST /quizzes/{id}/rooms/request — FACULTY, ownership-gated. Saves the chosen room set + optional backup room onto the quiz (DRAFT/REJECTED only). */
export function useRequestQuizRooms(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RequestQuizRoomsInput) =>
      apiFetch<Quiz>(`/quizzes/${id}/rooms/request`, { method: 'POST', body: input }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.quiz(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.quizRoomConflicts(id) });
    },
  });
}
