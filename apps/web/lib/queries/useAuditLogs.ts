'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { AuditLogEntry, PaginatedResult } from './types';

export interface UseAuditLogsParams {
  cursor?: string;
  limit?: number;
  entity_type?: string;
  entity_id?: string;
  actor_id?: string;
  date_from?: string;
  date_to?: string;
  action?: string;
  actor_email?: string;
  request_id?: string;
}

/** GET /audit-logs — ADMIN only, paginated + filterable. */
export function useAuditLogs(params: UseAuditLogsParams = {}) {
  const query: Record<string, string | undefined> = {
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
    entity_type: params.entity_type || undefined,
    entity_id: params.entity_id || undefined,
    actor_id: params.actor_id || undefined,
    date_from: params.date_from || undefined,
    date_to: params.date_to || undefined,
    action: params.action || undefined,
    actor_email: params.actor_email?.trim() || undefined,
    request_id: params.request_id?.trim() || undefined,
  };

  return useQuery({
    queryKey: queryKeys.auditLogs(query),
    queryFn: () => apiFetch<PaginatedResult<AuditLogEntry>>('/audit-logs', { query }),
    enabled: hasStoredSession(),
    staleTime: 30_000,
  });
}

/**
 * GET /audit-logs as a growing feed for the redesigned Audit log ("Load more" appends the next cursor page).
 * Same filters as `useAuditLogs`; changing any filter starts a fresh feed.
 */
export function useAuditLogFeed(params: Omit<UseAuditLogsParams, 'cursor'> = {}) {
  const query: Record<string, string | undefined> = {
    limit: String(params.limit ?? 50),
    entity_type: params.entity_type || undefined,
    entity_id: params.entity_id || undefined,
    actor_id: params.actor_id || undefined,
    date_from: params.date_from || undefined,
    date_to: params.date_to || undefined,
    action: params.action || undefined,
    actor_email: params.actor_email?.trim() || undefined,
    request_id: params.request_id?.trim() || undefined,
  };
  return useInfiniteQuery({
    queryKey: [...queryKeys.auditLogs(query), 'feed'] as const,
    queryFn: ({ pageParam }) => apiFetch<PaginatedResult<AuditLogEntry>>('/audit-logs', { query: { ...query, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: hasStoredSession(),
    staleTime: 30_000,
  });
}
