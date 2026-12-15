import type { SeatingPlan } from './queries/types';

type Seat = { id: string; rowIndex: number; colIndex: number; isActive: boolean };

export interface SharedRoomBalance {
  seats: number;
  own: number;
  other: number;
  /** The most students one class can have here while nobody sits beside or behind their own class. */
  mostPerClass: number;
  /** Pairs of the OTHER exam's students sitting side by side or one behind the other (same paper). */
  otherPairs: number;
}

/**
 * How well two exams sharing a room could alternate. A plan's own score only looks at its own students, so the other
 * class sitting together (because it is bigger than half the room) would otherwise go unsaid. Null when not shared.
 */
export function sharedRoomBalance(seats: Seat[], plan: Pick<SeatingPlan, 'assignments' | 'takenByOthers'>): SharedRoomBalance | null {
  const others = new Map((plan.takenByOthers ?? []).map((t) => [t.seatId, `${t.examSessionId}:${t.quizTitle}`]));
  const active = seats.filter((s) => s.isActive);
  if (others.size === 0 || active.length === 0) return null;
  const at = new Map(active.map((s) => [`${s.rowIndex}:${s.colIndex}`, s]));
  let otherPairs = 0;
  let even = 0;
  for (const s of active) {
    if ((s.rowIndex + s.colIndex) % 2 === 0) even += 1;
    const paper = others.get(s.id);
    if (!paper) continue;
    for (const next of [at.get(`${s.rowIndex}:${s.colIndex + 1}`), at.get(`${s.rowIndex + 1}:${s.colIndex}`)]) {
      if (next && others.get(next.id) === paper) otherPairs += 1;
    }
  }
  return { seats: active.length, own: plan.assignments.length, other: others.size, mostPerClass: Math.max(even, active.length - even), otherPairs };
}
