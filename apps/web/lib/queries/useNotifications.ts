'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { Notification, PaginatedResult } from './types';

export interface UseNotificationsParams {
  cursor?: string;
  limit?: number;
}

/**
 * GET /me/notifications — self-scoped to the caller, no role restriction
 * beyond being authenticated. The one data source genuinely available to
 * all three roles (ADMIN, FACULTY, STUDENT) for dashboard purposes.
 */
export function useNotifications(params: UseNotificationsParams = {}) {
  const query: Record<string, string | undefined> = {
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
  };

  return useQuery({
    queryKey: queryKeys.notifications(query),
    queryFn: () => apiFetch<PaginatedResult<Notification>>('/me/notifications', { query }),
    enabled: hasStoredSession(),
    staleTime: 30_000,
  });
}

export interface UseNotificationsFeedParams {
  unread?: boolean;
  /** Only these event types (an inbox category tab). */
  events?: string[];
  pageSize?: number;
}

/** The inbox list with "Load more": follows `next_cursor` page by page, filtered server-side. */
export function useNotificationsFeed(params: UseNotificationsFeedParams = {}) {
  const base: Record<string, string | undefined> = {
    limit: String(params.pageSize ?? 20),
    unread: params.unread ? 'true' : undefined,
    events: params.events?.length ? params.events.join(',') : undefined,
  };
  return useInfiniteQuery({
    queryKey: ['notifications', 'list', 'feed', base] as const,
    queryFn: ({ pageParam }) => apiFetch<PaginatedResult<Notification>>('/me/notifications', { query: { ...base, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: hasStoredSession(),
    staleTime: 30_000,
  });
}

/** GET /me/notifications/unread-count — the true unread total (not just the loaded page). */
export function useUnreadNotificationCount() {
  return useQuery({
    queryKey: ['notifications', 'list', 'unread-count'] as const,
    queryFn: () => apiFetch<{ unread: number }>('/me/notifications/unread-count'),
    enabled: hasStoredSession(),
    staleTime: 30_000,
  });
}
