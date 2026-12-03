'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { queryKeys } from '../queries/queryKeys';
import type { RoomShare } from '../queries/types';

function useInvalidateShares() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.roomShares });
    queryClient.invalidateQueries({ queryKey: queryKeys.navCounts });
    queryClient.invalidateQueries({ queryKey: ['quizzes'] });
  };
}

/** POST /room-shares/{id}/accept — the first quiz's faculty agrees to share the room. */
export function useAcceptRoomShare() {
  const invalidate = useInvalidateShares();
  return useMutation({
    mutationFn: (id: string) => apiFetch<RoomShare>(`/room-shares/${id}/accept`, { method: 'POST' }),
    onSuccess: invalidate,
  });
}

/** POST /room-shares/{id}/decline — reason required; the asking quiz goes back to choosing another room. */
export function useDeclineRoomShare() {
  const invalidate = useInvalidateShares();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiFetch<RoomShare>(`/room-shares/${id}/decline`, { method: 'POST', body: { reason } }),
    onSuccess: invalidate,
  });
}
