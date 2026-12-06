'use client';

import { useQuery } from '@tanstack/react-query';
import { hasStoredSession } from '../token-storage';
import { fetchList } from './fetch-list';
import type { EnrollmentRow } from './types';

export interface UseEnrollmentsParams {
  subjectId?: string;
  academicYear?: string;
  semester?: number;
  batchIds?: string[];
  status?: EnrollmentRow['status'];
  search?: string;
  cursor?: string;
  limit?: number;
  /** Every page — for "who is already enrolled" checks over a few sections. */
  all?: boolean;
  enabled?: boolean;
}

/** GET /enrollments — ADMIN: enrollments with student, batch and subject labels. */
export function useEnrollments(params: UseEnrollmentsParams = {}) {
  const query: Record<string, string | undefined> = {
    subject_id: params.subjectId || undefined,
    academic_year: params.academicYear?.trim() || undefined,
    semester: params.semester ? String(params.semester) : undefined,
    batch_id: params.batchIds?.length ? [...params.batchIds].sort().join(',') : undefined,
    status: params.status,
    search: params.search?.trim() || undefined,
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
    all: params.all ? 'true' : undefined,
  };
  return useQuery({
    queryKey: ['enrollments', 'list', query] as const,
    queryFn: () => fetchList<EnrollmentRow>('/enrollments', query),
    enabled: hasStoredSession() && (params.enabled ?? true),
    staleTime: 15_000,
  });
}
