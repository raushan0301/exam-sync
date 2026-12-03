'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Modal, SkeletonText, Textarea } from '@/components/ui';
import type { BadgeColor } from '@/components/ui/Badge';
import { useRoomShares } from '@/lib/queries/useRoomShares';
import { useAcceptRoomShare, useDeclineRoomShare } from '@/lib/mutations/useRoomShareMutations';
import { mapError } from '@/lib/error-mapping';
import { formatTime } from '@/lib/format-time';
import type { RoomShare, RoomShareStatus } from '@/lib/queries/types';

const STATUS: Record<RoomShareStatus, { label: string; color: BadgeColor }> = {
  PENDING: { label: 'Waiting', color: 'warning' },
  ACCEPTED: { label: 'Agreed', color: 'success' },
  DECLINED: { label: 'Declined', color: 'danger' },
  CANCELLED: { label: 'Closed', color: 'neutral' },
};

export function roomLabel(share: Pick<RoomShare, 'room'>): string {
  return `${share.room.building}-${share.room.roomNumber}`;
}

function when(share: RoomShare): string {
  return `${share.shareDate.slice(0, 10)}, ${formatTime(share.startTime)}–${formatTime(share.endTime)}`;
}

/**
 * The faculty member's room-share requests. INCOMING rows (someone wants to
 * join a room your quiz uses) can be accepted or declined with a reason;
 * OUTGOING rows show where your own quiz is waiting.
 */
export function RoomShareList() {
  const sharesQuery = useRoomShares();
  const accept = useAcceptRoomShare();
  const decline = useDeclineRoomShare();
  const [declining, setDeclining] = useState<RoomShare | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (sharesQuery.isLoading) return <Card><SkeletonText lines={4} /></Card>;
  if (sharesQuery.isError) {
    return <ErrorState description={mapError(sharesQuery.error).description} onRetry={() => sharesQuery.refetch()} />;
  }
  const shares = sharesQuery.data ?? [];
  const incoming = shares.filter((s) => s.direction === 'INCOMING');
  const outgoing = shares.filter((s) => s.direction === 'OUTGOING');

  async function onAccept(share: RoomShare) {
    setError(null);
    try {
      await accept.mutateAsync(share.id);
    } catch (err) {
      setError(mapError(err).description);
    }
  }

  async function onDecline() {
    if (!declining) return;
    setError(null);
    try {
      await decline.mutateAsync({ id: declining.id, reason: reason.trim() });
      setDeclining(null);
      setReason('');
    } catch (err) {
      setError(mapError(err).description);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <Alert color="danger" title="Couldn't update the request" dismissible>
          {error}
        </Alert>
      )}

      <Card header={<h2 className="text-sm font-semibold text-text">Asking to share your rooms</h2>} padding="dense">
        {incoming.length === 0 ? (
          <EmptyState title="No requests" description="When another faculty member wants to hold their exam in a room your quiz uses, it shows here." />
        ) : (
          <ul className="flex flex-col divide-y divide-border" data-testid="incoming-shares">
            {incoming.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-text">{s.requesterName}</span>
                    <Badge color={STATUS[s.status].color}>{STATUS[s.status].label}</Badge>
                  </div>
                  <p className="text-text">
                    wants to hold &ldquo;{s.requesterQuiz.title}&rdquo; ({s.seatsRequested} seats) in <strong>{roomLabel(s)}</strong>, which
                    your quiz &ldquo;{s.ownerQuiz.title}&rdquo; uses.
                  </p>
                  <p className="text-text-muted">{when(s)} · room has {s.room.capacity} seats</p>
                  {s.status === 'DECLINED' && s.declineReason && <p className="text-text-muted">Your reason: {s.declineReason}</p>}
                </div>
                {s.status === 'PENDING' && (
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => { setDeclining(s); setReason(''); }}>
                      Decline
                    </Button>
                    <Button onClick={() => onAccept(s)} loading={accept.isPending && accept.variables === s.id}>
                      Accept
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card header={<h2 className="text-sm font-semibold text-text">Your requests to share</h2>} padding="dense">
        {outgoing.length === 0 ? (
          <EmptyState title="No requests" description="If you pick a room another faculty member's quiz already uses, they are asked when you submit." />
        ) : (
          <ul className="flex flex-col divide-y divide-border" data-testid="outgoing-shares">
            {outgoing.map((s) => (
              <li key={s.id} className="flex flex-col gap-1 py-3 text-sm">
                <div className="flex items-center gap-2">
                  <Link href={`/faculty/quizzes/${s.requesterQuiz.id}`} className="font-medium text-primary hover:underline">
                    {s.requesterQuiz.title}
                  </Link>
                  <Badge color={STATUS[s.status].color}>{STATUS[s.status].label}</Badge>
                </div>
                <p className="text-text">
                  {s.status === 'PENDING'
                    ? `Waiting for ${s.ownerName} to agree to share ${roomLabel(s)}.`
                    : s.status === 'ACCEPTED'
                      ? `${s.ownerName} agreed to share ${roomLabel(s)}.`
                      : s.status === 'DECLINED'
                        ? `${s.ownerName} declined to share ${roomLabel(s)}${s.declineReason ? `: ${s.declineReason}` : '.'}`
                        : `Request for ${roomLabel(s)} closed.`}
                </p>
                <p className="text-text-muted">{when(s)} · {s.seatsRequested} seats · shared with &ldquo;{s.ownerQuiz.title}&rdquo;</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal
        open={!!declining}
        onOpenChange={(open) => { if (!open) setDeclining(null); }}
        title="Decline sharing this room?"
        description={declining ? `${declining.requesterName}'s quiz goes back to choosing another room. They will see your reason.` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeclining(null)} disabled={decline.isPending}>Cancel</Button>
            <Button variant="destructive" onClick={onDecline} loading={decline.isPending} disabled={!reason.trim()}>Decline</Button>
          </>
        }
      >
        <Textarea label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
      </Modal>
    </div>
  );
}
