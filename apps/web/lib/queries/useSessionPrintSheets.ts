'use client';

import { useQueries } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import { queryKeys } from './queryKeys';
import type { ExamSessionDetail, RoomSeat, SeatingPlan } from './types';
import type { PrintSheet } from '@/components/seating/PrintSeatingPlan';

/**
 * Everything "Print seating plans" needs for every room of a session: each room's current plan and its seats. Uses
 * the same cache entries as the seating section, so opening both costs no extra requests.
 */
export function useSessionPrintSheets(session: ExamSessionDetail, enabled = true): { sheets: PrintSheet[]; loading: boolean } {
  const on = enabled && hasStoredSession();
  const current = useQueries({
    queries: session.rooms.map((room) => ({
      queryKey: queryKeys.currentSeatingPlan(session.id, room.id),
      queryFn: () => apiFetch<{ seating_plan_id: string | null }>(`/exam-sessions/${session.id}/seating/current?room_id=${room.id}`),
      enabled: on,
    })),
  });
  const plans = useQueries({
    queries: current.map((q) => ({
      queryKey: queryKeys.seatingPlan(q.data?.seating_plan_id ?? ''),
      queryFn: () => apiFetch<SeatingPlan>(`/seating-plans/${q.data?.seating_plan_id}`),
      enabled: on && !!q.data?.seating_plan_id,
      staleTime: 10_000,
    })),
  });
  const seats = useQueries({
    queries: session.rooms.map((room) => ({
      queryKey: queryKeys.roomSeats(room.id),
      queryFn: () => apiFetch<RoomSeat[]>(`/rooms/${room.id}/seats`),
      enabled: on,
      staleTime: 30_000,
    })),
  });

  const sheets = session.rooms.flatMap((room, i): PrintSheet[] => {
    const plan = plans[i]?.data;
    if (!plan || plan.assignments.length === 0) return [];
    return [
      {
        room,
        seats: seats[i]?.data ?? [],
        assignments: plan.assignments,
        takenByOthers: plan.takenByOthers,
        statusLabel: plan.status === 'FINALIZED' ? 'Finalized' : 'Draft — not finalized yet',
      },
    ];
  });
  const loading = [...current, ...plans, ...seats].some((q) => q.isLoading);
  return { sheets, loading };
}
