import type { QuizDetail } from '@/lib/queries/types';

export interface QuizAllocatedRoomsPanelProps {
  quiz: QuizDetail;
}

/**
 * Read-only "final answer" card: once this quiz's exam session has had
 * rooms actually approved/allocated (`exam_session_rooms`, via
 * RoomAllocationService.allocate — the real, seat-counted booking, not
 * the preliminary `requestedRoomIds` recommendation), show exactly what
 * was booked. Shown to both FACULTY and ADMIN whenever it exists,
 * regardless of quiz status.
 */
export function QuizAllocatedRoomsPanel({ quiz }: QuizAllocatedRoomsPanelProps) {
  const rooms = quiz.examSession?.rooms ?? [];
  if (rooms.length === 0) return null;

  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {rooms.map((r) => {
        const pct = r.capacity ? Math.min(100, Math.round((r.allocatedCapacity / r.capacity) * 100)) : 0;
        return (
          <li key={r.id} className="rounded-lg border border-border bg-neutral-50 p-4 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="tabular-nums text-base font-semibold text-primary-900">{r.roomNumber}</p>
                <p className="text-xs text-text-muted">
                  {r.building} · Floor {r.floor}
                </p>
              </div>
              <span className="rounded bg-success-bg px-2 py-0.5 text-xs font-medium text-success-text">Allocated</span>
            </div>
            <div className="mt-3 flex justify-between text-xs">
              <span className="text-text-muted">Seats used</span>
              <span className="tabular-nums text-text">
                {r.allocatedCapacity} / {r.capacity} seats
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-200" aria-hidden="true">
              <div className="h-full rounded-full bg-primary-800" style={{ width: `${pct}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
