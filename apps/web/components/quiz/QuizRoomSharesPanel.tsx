'use client';

import Link from 'next/link';
import { Badge } from '@/components/ui';
import { formatTime } from '@/lib/format-time';
import { roomLabel } from '@/lib/room-labels';
import type { RoomShare } from '@/lib/queries/types';

/**
 * Room-share requests this quiz is part of. OUTGOING: this quiz asked to use
 * free seats in a room another faculty's quiz already uses. INCOMING:
 * another quiz asked to join this quiz's room.
 */
export function QuizRoomSharesPanel({ shares, role }: { shares: RoomShare[]; role: 'ADMIN' | 'FACULTY' }) {
  return (
    <ul className="flex flex-col gap-2 text-sm" data-testid="quiz-room-shares">
      {shares.map((s) => {
        const room = roomLabel(s.room);
        const time = `${s.shareDate.slice(0, 10)}, ${formatTime(s.startTime)}–${formatTime(s.endTime)}`;
        if (s.direction === 'OUTGOING') {
          return (
            <li key={s.id} className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2">
                {s.status === 'PENDING' && <Badge color="warning">Waiting for {s.ownerName}</Badge>}
                {s.status === 'ACCEPTED' && <Badge color="success">Agreed</Badge>}
                {s.status === 'DECLINED' && <Badge color="danger">Declined</Badge>}
                <span className="text-text">
                  {s.status === 'PENDING'
                    ? `Waiting for ${s.ownerName} to agree to share ${room}.`
                    : s.status === 'ACCEPTED'
                      ? `${s.ownerName} agreed to share ${room}.`
                      : `${s.ownerName} declined to share ${room}${s.declineReason ? `: ${s.declineReason}` : '.'}`}
                </span>
              </div>
              <span className="text-text-muted">
                With &ldquo;{s.ownerQuiz.title}&rdquo; · {time} · {s.seatsRequested} seats
              </span>
            </li>
          );
        }
        return (
          <li key={s.id} className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              {s.status === 'PENDING' && <Badge color="warning">Needs your answer</Badge>}
              {s.status === 'ACCEPTED' && <Badge color="success">Agreed</Badge>}
              {s.status === 'DECLINED' && <Badge color="danger">Declined</Badge>}
              <span className="text-text">
                {s.requesterName}&rsquo;s &ldquo;{s.requesterQuiz.title}&rdquo; {s.status === 'PENDING' ? 'asks to share' : 'shares'} {room} ({s.seatsRequested} seats).
              </span>
            </div>
            <span className="text-text-muted">
              {time}
              {role === 'FACULTY' && s.status === 'PENDING' && (
                <>
                  {' · '}
                  <Link href="/faculty/room-shares" className="text-primary hover:underline">Answer in Room Share Requests</Link>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
