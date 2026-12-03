'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { RoomShare } from './types';

/**
 * GET /room-shares — FACULTY only. The caller's share requests: INCOMING
 * (another faculty asks to join a room the caller's quiz uses) and OUTGOING
 * (the caller's quiz asked to join someone else's). Waiting ones come first.
 */
export function useRoomShares(enabled = true) {
  return useQuery({
    queryKey: queryKeys.roomShares,
    queryFn: () => apiFetch<RoomShare[]>('/room-shares'),
    enabled: hasStoredSession() && enabled,
    staleTime: 15_000,
  });
}
