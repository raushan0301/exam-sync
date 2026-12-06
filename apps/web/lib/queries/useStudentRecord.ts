'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import type { StudentProfile, StudentScheduleEntry } from './types';

/** GET /students/{id}/profile — ADMIN: the student's program, batch, term and subjects (same shape as their own page). */
export function useStudentRecordProfile(studentId: string | undefined) {
  return useQuery({
    queryKey: ['students', 'record', studentId, 'profile'] as const,
    queryFn: () => apiFetch<StudentProfile>(`/students/${studentId}/profile`),
    enabled: hasStoredSession() && !!studentId,
    staleTime: 30_000,
  });
}

/** GET /students/{id}/exam-schedule — ADMIN: the student's exams with room and seat (same rows they see). */
export function useStudentRecordSchedule(studentId: string | undefined) {
  return useQuery({
    queryKey: ['students', 'record', studentId, 'schedule'] as const,
    queryFn: () => apiFetch<StudentScheduleEntry[]>(`/students/${studentId}/exam-schedule`),
    enabled: hasStoredSession() && !!studentId,
    staleTime: 30_000,
  });
}
