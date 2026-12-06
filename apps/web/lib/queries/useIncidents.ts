'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import { fetchList } from './fetch-list';
import type { Incident, IncidentCounts, IncidentHistoryEntry, IncidentSeverity, IncidentStatus } from './types';

export interface UseIncidentsParams {
  status?: IncidentStatus;
  severity?: IncidentSeverity;
  examSessionId?: string;
  /** Roll number, student name, room number or session name (ADMIN triage). */
  search?: string;
  cursor?: string;
  limit?: number;
  /** Fetch EVERY page (follows `next_cursor`) instead of one page — for views that must show/count all rows. */
  all?: boolean;
}

/**
 * GET /incidents — self-scoped server-side (FACULTY sees only incidents
 * they reported, ADMIN sees all, optionally filtered by status/severity).
 */
export function useIncidents(params: UseIncidentsParams = {}) {
  const query: Record<string, string | undefined> = {
    status: params.status,
    severity: params.severity,
    exam_session_id: params.examSessionId,
    search: params.search?.trim() || undefined,
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
    all: params.all ? 'true' : undefined,
  };

  return useQuery({
    queryKey: queryKeys.incidents(query),
    queryFn: () => fetchList<Incident>('/incidents', query),
    enabled: hasStoredSession(),
    staleTime: 30_000,
  });
}

/**
 * GET /incidents/{id}/history — ADMIN, or the FACULTY who reported the
 * incident (any other faculty gets a 404).
 */
export function useIncidentHistory(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.incidentHistory(id ?? ''),
    queryFn: () => apiFetch<IncidentHistoryEntry[]>(`/incidents/${id}/history`),
    enabled: hasStoredSession() && !!id,
    staleTime: 10_000,
  });
}

/** GET /incidents/counts — ADMIN: per-status totals, open critical, resolved in the last 7 days. */
export function useIncidentCounts() {
  return useQuery({
    queryKey: ['incidents', 'counts'] as const,
    queryFn: () => apiFetch<IncidentCounts>('/incidents/counts'),
    enabled: hasStoredSession(),
    staleTime: 15_000,
  });
}

/** GET /incidents/{id} — ADMIN: one incident with display labels, so a `?open=` link works even when it is not on the current page. */
export function useIncident(id: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.incident(id ?? ''),
    queryFn: () => apiFetch<Incident>(`/incidents/${id}`),
    enabled: hasStoredSession() && !!id,
    staleTime: 10_000,
  });
}
