'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import { fetchList } from './fetch-list';
import type { AcademicStatus, Faculty } from './types';

export interface UseFacultyParams {
  status?: AcademicStatus;
  search?: string;
  departmentId?: string;
  /** Only faculty with no current teaching assignment. */
  unassigned?: boolean;
  cursor?: string;
  limit?: number;
  /** Fetch EVERY page (follows `next_cursor`) instead of one page — for pick-lists that must show all rows. */
  all?: boolean;
  /** `false` defers the fetch (e.g. until the picker that needs it is opened). */
  enabled?: boolean;
}

/** GET /faculty — ADMIN or FACULTY (used by InvigilatorPanel's "Assign Invigilator" picker). Supports search (faculty.controller.ts). */
export function useFaculty(params: UseFacultyParams = {}) {
  const query: Record<string, string | undefined> = {
    status: params.status,
    search: params.search || undefined,
    department_id: params.departmentId,
    unassigned: params.unassigned ? 'true' : undefined,
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
    all: params.all ? 'true' : undefined,
  };

  return useQuery({
    queryKey: queryKeys.faculty(query),
    queryFn: () => fetchList<Faculty>('/faculty', query),
    enabled: hasStoredSession() && params.enabled !== false,
    staleTime: 30_000,
  });
}

/** GET /faculty/count — ADMIN. How many faculty match the list's filters, over all pages. */
export function useFacultyCount(params: Pick<UseFacultyParams, 'status' | 'search' | 'departmentId' | 'unassigned'> = {}) {
  const query = {
    status: params.status,
    search: params.search || undefined,
    department_id: params.departmentId,
    unassigned: params.unassigned ? 'true' : undefined,
  };
  return useQuery({
    // Under the list's key, so whatever refreshes the list (add, edit, import) refreshes the count too.
    queryKey: queryKeys.faculty({ ...query, count: 'true' }),
    queryFn: () => apiFetch<{ total: number }>('/faculty/count', { query }),
    enabled: hasStoredSession(),
    staleTime: 30_000,
  });
}

/**
 * GET /faculty/me — resolves the calling FACULTY's own Faculty row.
 * `GET /users/me` has a fixed, documented shape with no `facultyId`, so
 * this is the only way pages like "My Invigilation Duties"/"My
 * Assignments" can learn their own faculty id to call their own
 * faculty-scoped GETs. 404s for a non-faculty actor.
 */
export function useMyFaculty(enabled = true) {
  return useQuery({
    queryKey: ['faculty', 'me'] as const,
    queryFn: () => apiFetch<Faculty>('/faculty/me'),
    enabled: hasStoredSession() && enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** GET /faculty/{id} — one faculty member (ADMIN), so a `?open=` link works even when the row is not on the current page. */
export function useFacultyMember(id: string | null | undefined) {
  return useQuery({
    queryKey: ['faculty', 'detail', id ?? ''] as const,
    queryFn: () => apiFetch<Faculty>(`/faculty/${id}`),
    enabled: hasStoredSession() && !!id,
    staleTime: 30_000,
  });
}
