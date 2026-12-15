import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { SharedRoomPartner } from './types';

/** GET /exam-sessions/{id}/seating/shared?room_id= — the other exams in this room at an overlapping time. */
export function sharedSeatingQuery(sessionId: string, roomId: string, enabled = true) {
  return {
    queryKey: queryKeys.sharedSeating(sessionId, roomId),
    queryFn: () => apiFetch<{ partners: SharedRoomPartner[] }>(`/exam-sessions/${sessionId}/seating/shared?room_id=${roomId}`),
    enabled: enabled && hasStoredSession() && !!sessionId && !!roomId,
    staleTime: 0,
  };
}
