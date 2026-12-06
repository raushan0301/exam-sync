'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import type { Notification } from '../queries/types';

/**
 * PATCH /me/notifications/{id}/read — self-scoped, any role. No request
 * body. Idempotent server-side (already-read is a silent no-op success).
 * Invalidates the notifications list so `readAt` refreshes everywhere it's
 * rendered (inbox page + the M3 NotificationsPanel dashboard widget).
 */
export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<Notification | null>(`/me/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', 'list'] });
      // The sidebar's Notifications badge is the unread count from /me/nav-counts.
      queryClient.invalidateQueries({ queryKey: ['nav-counts'] });
    },
  });
}

/** PATCH /me/notifications/read-all — marks every unread notification of the caller read. */
export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<{ updated: number }>('/me/notifications/read-all', { method: 'PATCH' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', 'list'] });
      // The sidebar's Notifications badge is the unread count from /me/nav-counts.
      queryClient.invalidateQueries({ queryKey: ['nav-counts'] });
    },
  });
}
