'use client';

import { useState } from 'react';
import { Lock, Users } from 'lucide-react';
import { Button } from '@/components/ui';
import { formatTime } from '@/lib/format-time';
import type { AvailableRoomOption, ClosedRoom, SharedHold } from '@/lib/queries/types';

const FIRST_SHOWN = 4;

const seats = (n: number) => `${n} seat${n === 1 ? '' : 's'}`;

/** "Dr A · CS201 · DBMS Quiz · 10:00–11:00 · 30 seats" — one other exam in the room. */
function whoText(h: SharedHold): string {
  const time = h.startTime && h.endTime ? `${formatTime(h.startTime)}–${formatTime(h.endTime)}` : null;
  return [h.ownerName || 'Another faculty member', h.subjectCode, h.quizTitle, time, seats(h.seats)].filter(Boolean).join(' · ');
}

function RoomName({ room }: { room: { building: string; roomNumber: string } }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className="tabular-nums text-base font-semibold text-text">{room.roomNumber}</span>
      <span className="text-xs text-text-muted">{room.building}</span>
    </span>
  );
}

/**
 * Rooms another exam already uses at this time but that still have free seats: two teachers can hold different subjects
 * there together. Says who is in the room, how many seats are left and what one click does. Rooms that can't be shared
 * any more are listed underneath with the reason, so a room never just disappears.
 */
export function ShareRoomSection({
  rooms,
  closedRooms,
  onAdd,
}: {
  /** Shareable rooms not yet in the request. */
  rooms: AvailableRoomOption[];
  closedRooms: ClosedRoom[];
  onAdd: (roomId: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  if (rooms.length === 0 && closedRooms.length === 0) return null;
  const sorted = [...rooms].sort((a, b) => b.capacity - a.capacity);
  const shown = showAll ? sorted : sorted.slice(0, FIRST_SHOWN);

  return (
    <section aria-label="Share a room with another exam" className="flex flex-col gap-3 rounded-lg border border-border p-4" data-testid="share-room-section">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
          <Users size={16} className="text-primary-800" aria-hidden="true" /> Share a room with another exam
        </h3>
        <p className="mt-1 text-xs text-text-muted">
          Two exams can use one room at the same time, even for different subjects. Each class gets its own seats. If the room is another
          teacher&apos;s, they have to agree first. Exam-Sync asks them for you.
        </p>
      </div>

      {rooms.length > 0 && (
        <ul className="flex flex-col gap-2">
          {shown.map((r) => {
            const others = r.sharedWith ?? [];
            const ask = [...new Set(others.filter((h) => h.needsAgreement).map((h) => h.ownerName || 'its teacher'))];
            return (
              <li
                key={r.roomId}
                data-testid="shareable-room"
                className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <RoomName room={r} />
                    <span className="tabular-nums text-sm font-semibold text-success-text">{seats(r.capacity)} free for you</span>
                  </div>
                  {others.map((h) => (
                    <p key={h.quizId} className="mt-0.5 text-xs text-text-muted">
                      In the room: {whoText(h)}
                    </p>
                  ))}
                </div>
                <Button size="sm" variant="secondary" className="shrink-0" onClick={() => onAdd(r.roomId)} aria-label={`${ask.length > 0 ? `Ask ${ask.join(' and ')} to share` : 'Use'} room ${r.roomNumber}`}>
                  {ask.length > 0 ? `Ask ${ask.join(' and ')} to share` : 'Use this room'}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {sorted.length > FIRST_SHOWN && (
        <button type="button" className="self-start text-xs font-semibold text-primary-800 hover:underline" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show fewer' : `Show all ${sorted.length} rooms`}
        </button>
      )}

      {closedRooms.length > 0 && (
        <details className="text-xs text-text-muted" open={rooms.length === 0}>
          <summary className="cursor-pointer font-medium text-text">
            {closedRooms.length === 1 ? '1 room is' : `${closedRooms.length} rooms are`} in use and can&apos;t be shared at this time
          </summary>
          <ul className="mt-2 flex flex-col gap-2" data-testid="closed-rooms">
            {closedRooms.map((r) => (
              <li key={r.roomId} className="flex items-start gap-2">
                <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <span className="tabular-nums font-semibold text-text">{r.roomNumber}</span> ({r.building}):{' '}
                  {r.reason === 'FULL' ? 'no seats left.' : 'already has two exams, which is the most a room can hold.'}
                  {r.sharedWith.map((h) => (
                    <span key={h.quizId} className="block">
                      {whoText(h)}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
