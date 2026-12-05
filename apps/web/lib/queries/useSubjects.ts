'use client';

import { useQuery } from '@tanstack/react-query';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import { fetchList } from './fetch-list';
import type { Subject } from './types';

export interface UseSubjectsParams {
  /** Subjects use `is_active: boolean`, not a `status` enum (confirmed in subjects.controller.ts). */
  isActive?: boolean;
  search?: string;
  departmentId?: string;
  programId?: string;
  cursor?: string;
  limit?: number;
  /** Fetch EVERY page (follows `next_cursor`) instead of one page — for pick-lists that must show all rows. */
  all?: boolean;
  /** `false` defers the fetch (e.g. until the picker that needs it is opened). */
  enabled?: boolean;
}

/** GET /subjects — confirmed query params: cursor, limit, search, isActive, department_id, program_id. */
export function useSubjects(params: UseSubjectsParams = {}) {
  const query: Record<string, string | undefined> = {
    isActive: params.isActive === undefined ? undefined : String(params.isActive),
    search: params.search || undefined,
    department_id: params.departmentId,
    program_id: params.programId,
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
    all: params.all ? 'true' : undefined,
  };

  return useQuery({
    queryKey: queryKeys.subjects(query),
    queryFn: () => fetchList<Subject>('/subjects', query),
    enabled: hasStoredSession() && params.enabled !== false,
    staleTime: 30_000,
  });
}
