import type { SharedHold } from '@/lib/queries/types';

const seats = (n: number) => `${n} seat${n === 1 ? '' : 's'}`;

const STAGE_NOTE: Record<NonNullable<SharedHold['stage']>, string> = {
  REQUESTED: ' (waiting for approval)',
  APPROVED: '',
  ALLOCATED: '',
};

/**
 * Says another exam already uses this room at the same time — so a room that shows as "available" is understood to be
 * shared, not empty — and whether that exam's faculty still has to agree. `left` is the seats still free for this
 * request when known.
 */
export function SharedRoomNote({ sharedWith, left, className }: { sharedWith?: SharedHold[]; left?: number; className?: string }) {
  if (!sharedWith || sharedWith.length === 0) return null;
  const who = sharedWith
    .map((h) => `${h.quizTitle}${h.ownerName ? ` (${h.ownerName})` : ''} holds ${seats(h.seats)}${h.stage ? STAGE_NOTE[h.stage] : ''}`)
    .join(' · ');
  const owners = [...new Set(sharedWith.filter((h) => h.needsAgreement).map((h) => h.ownerName || 'its faculty'))];
  const waiting = sharedWith.some((h) => h.agreement === 'PENDING');
  const agreed = sharedWith.some((h) => h.agreement === 'ACCEPTED');
  return (
    <div data-testid="shared-room-note" className={className ?? 'text-xs text-info-text'}>
      <p>
        Shared room: {who} at this time{left !== undefined ? ` — ${left} seat${left === 1 ? '' : 's'} left for you` : ' — the room is shared, not full'}.
      </p>
      {owners.length > 0 && (
        <p data-testid="shared-room-agreement" className="font-medium text-warning-text">
          {waiting
            ? `Waiting for ${owners.join(' and ')} to agree to share it.`
            : `${owners.join(' and ')} must agree to share it — they are asked automatically.`}
        </p>
      )}
      {sharedWith.some((h) => h.waitingForYou) && (
        <p data-testid="shared-room-agreement" className="font-medium text-warning-text">
          They asked to share this room with you. Answer in Room Share Requests.
        </p>
      )}
      {owners.length === 0 && agreed && <p data-testid="shared-room-agreement">Agreed to share.</p>}
    </div>
  );
}
