'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { StudentProfile } from './types';

/** GET /me/student-profile — the logged-in student's name, roll number, batch and current subjects (STUDENT only). */
export function useStudentProfile(enabled = true) {
  return useQuery({
    queryKey: queryKeys.myStudentProfile(),
    queryFn: () => apiFetch<StudentProfile>('/me/student-profile'),
    enabled: enabled && hasStoredSession(),
    staleTime: 5 * 60_000,
  });
}
