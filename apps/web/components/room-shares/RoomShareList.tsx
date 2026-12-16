'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Inbox } from 'lucide-react';
import { Alert, Badge, Button, Card, ErrorState, Modal, SkeletonText, Textarea, cn } from '@/components/ui';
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

type Filter = 'ALL' | RoomShareStatus;
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'PENDING', label: 'Waiting' },
  { value: 'ACCEPTED', label: 'Agreed' },
  { value: 'DECLINED', label: 'Declined' },
  { value: 'CANCELLED', label: 'Closed' },
];

function FilterChips({ value, onChange, label }: { value: Filter; onChange: (f: Filter) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {FILTERS.map((f) => (
        <button
          key={f.value}
          type="button"
          aria-pressed={value === f.value}
          onClick={() => onChange(f.value)}
          className={cn(
            'h-7 rounded px-2.5 text-xs font-medium',
            value === f.value ? 'bg-primary-900 text-white' : 'bg-neutral-100 text-text-muted hover:text-text',
          )}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

function RoomTile({ share, own, strong }: { share: RoomShare; own?: boolean; strong?: boolean }) {
  return (
    <div
      className={cn(
        // Phones: a compact one-line strip above the details (a side tile squeezed the text to two words a line).
        'flex shrink-0 flex-row items-baseline gap-2 self-start rounded-lg px-3 py-1.5 sm:w-28 sm:flex-col sm:items-center sm:gap-0 sm:self-auto sm:py-2 sm:text-center',
        strong
          ? 'bg-primary-900 text-white'
          : share.status === 'DECLINED' || share.status === 'CANCELLED'
            ? 'bg-neutral-100 text-text'
            : 'bg-primary-50 text-primary-900',
      )}
    >
      <span className="text-2xs font-semibold uppercase tracking-wide opacity-80">{own ? 'Your room' : 'Room'}</span>
      <span className="tabular-nums text-xl font-semibold">{share.room.roomNumber}</span>
      <span className="text-2xs opacity-80">{share.room.capacity} cap</span>
    </div>
  );
}

function OverlapPill({ share }: { share: RoomShare }) {
  return (
    <span className="rounded bg-info-bg px-2 py-0.5 tabular-nums text-xs text-info-text">
      Overlap: {share.startTime.slice(0, 5)} – {share.endTime.slice(0, 5)}
    </span>
  );
}

function EmptyCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-xl border border-border bg-surface px-6 py-8 text-center">
      <Inbox size={20} className="text-text-muted" aria-hidden="true" />
      <p className="text-sm font-semibold text-text">{title}</p>
      <p className="text-xs text-text-muted">{text}</p>
    </div>
  );
}

function NoneForFilter({ filter }: { filter: Filter }) {
  const label = FILTERS.find((f) => f.value === filter)?.label.toLowerCase() ?? '';
  return <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted">No {label} requests.</p>;
}

const quizLine = (q: RoomShare['requesterQuiz']) => (q.subject ? `${q.subject.code} · ${q.subject.name} — ${q.title}` : `“${q.title}”`);
const decided = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

/** "A-101" when the room number already names it (no "Block A-A-101"), else "B-107". */
export function roomLabel(share: Pick<RoomShare, 'room'>): string {
  return /[a-z]/i.test(share.room.roomNumber) ? share.room.roomNumber : `${share.room.building}-${share.room.roomNumber}`;
}

function when(share: RoomShare): string {
  const day = new Date(`${share.shareDate.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `${day} · ${formatTime(share.startTime)} – ${formatTime(share.endTime)}`;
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
  const [confirmAll, setConfirmAll] = useState(false);
  const [acceptingAll, setAcceptingAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [inFilter, setInFilter] = useState<Filter>('ALL');
  const [outFilter, setOutFilter] = useState<Filter>('ALL');

  if (sharesQuery.isLoading)
    return (
      <Card>
        <SkeletonText lines={4} />
      </Card>
    );
  if (sharesQuery.isError) {
    return <ErrorState description={mapError(sharesQuery.error).description} onRetry={() => sharesQuery.refetch()} />;
  }
  const shares = sharesQuery.data ?? [];
  const incoming = shares.filter((s) => s.direction === 'INCOMING');
  const outgoing = shares.filter((s) => s.direction === 'OUTGOING');
  const pendingIncoming = incoming.filter((s) => s.status === 'PENDING');

  async function onAccept(share: RoomShare) {
    setError(null);
    try {
      await accept.mutateAsync(share.id);
    } catch (err) {
      setError(mapError(err).description);
    }
  }

  /** Accepts every waiting request one by one; a request that can't be accepted is reported and the rest still go through. */
  async function onAcceptAll() {
    setError(null);
    setNotice(null);
    setAcceptingAll(true);
    const failures: string[] = [];
    let accepted = 0;
    for (const share of pendingIncoming) {
      try {
        await accept.mutateAsync(share.id);
        accepted += 1;
      } catch (err) {
        failures.push(`${roomLabel(share)} (${share.requesterQuiz.title}): ${mapError(err).description}`);
      }
    }
    setAcceptingAll(false);
    setConfirmAll(false);
    if (accepted > 0) setNotice(`Accepted ${accepted} request${accepted === 1 ? '' : 's'}.`);
    if (failures.length > 0) setError(`${failures.length} request${failures.length === 1 ? '' : 's'} could not be accepted — ${failures.join('; ')}`);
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

  const filtered = (list: RoomShare[], f: Filter) => (f === 'ALL' ? list : list.filter((s) => s.status === f));

  return (
    <div className="flex flex-col gap-6">
      {notice && (
        <Alert key={notice} color="success" dismissible>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert color="danger" title="Couldn't update the request" dismissible>
          {error}
        </Alert>
      )}

      <section aria-label="Asking to share your rooms" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-text">
            Asking to share your rooms
            <span className="rounded-full bg-primary-900 px-2 tabular-nums text-xs text-white">{incoming.length}</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {pendingIncoming.length > 1 && (
              <Button size="sm" onClick={() => setConfirmAll(true)} disabled={acceptingAll || accept.isPending}>
                Accept all ({pendingIncoming.length})
              </Button>
            )}
            <FilterChips value={inFilter} onChange={setInFilter} label="Filter incoming requests" />
          </div>
        </div>
        {incoming.length === 0 ? (
          <EmptyCard
            title="No room share requests for your rooms"
            text="When another faculty member asks to share one of your rooms, it appears here."
          />
        ) : filtered(incoming, inFilter).length === 0 ? (
          <NoneForFilter filter={inFilter} />
        ) : (
          <ul className="flex flex-col gap-3" data-testid="incoming-shares">
            {filtered(incoming, inFilter).map((s) => (
              <li key={s.id} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
                <RoomTile share={s} own strong={s.status === 'PENDING'} />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-text">{s.requesterName}</span>
                    <Badge color={STATUS[s.status].color}>{STATUS[s.status].label}</Badge>
                    <OverlapPill share={s} />
                  </div>
                  <p className="mt-1 text-text">
                    {quizLine(s.requesterQuiz)} wants {s.seatsRequested} seats in <strong className="tabular-nums">{roomLabel(s)}</strong>, which your
                    quiz &ldquo;{s.ownerQuiz.title}&rdquo; uses.
                  </p>
                  <p className="tabular-nums text-xs text-text-muted">{when(s)}</p>
                  {s.status === 'ACCEPTED' && (
                    <p className="mt-1 text-xs text-success-text">Seats are first come, first served when seating is generated.</p>
                  )}
                  {s.status === 'DECLINED' && s.declineReason && <p className="mt-1 text-xs text-danger-text">Your reason: {s.declineReason}</p>}
                </div>
                {s.status === 'PENDING' ? (
                  <div className="flex gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setDeclining(s);
                        setReason('');
                      }}
                      disabled={acceptingAll}
                    >
                      Decline
                    </Button>
                    <Button onClick={() => onAccept(s)} loading={accept.isPending && accept.variables === s.id} disabled={acceptingAll}>
                      Agree to share
                    </Button>
                  </div>
                ) : (
                  s.decidedAt && (
                    <span className="text-xs text-text-muted">
                      {STATUS[s.status].label} on {decided(s.decidedAt)}
                    </span>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Your requests to share" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-text">
            Your requests to share
            <span className="rounded-full bg-neutral-100 px-2 tabular-nums text-xs text-text-muted">{outgoing.length}</span>
          </h2>
          <FilterChips value={outFilter} onChange={setOutFilter} label="Filter your requests" />
        </div>
        {outgoing.length === 0 ? (
          <EmptyCard
            title="You haven't asked to share any rooms"
            text="If you pick a room another faculty member's quiz already uses, they are asked when you send your request."
          />
        ) : filtered(outgoing, outFilter).length === 0 ? (
          <NoneForFilter filter={outFilter} />
        ) : (
          <ul className="flex flex-col gap-3" data-testid="outgoing-shares">
            {filtered(outgoing, outFilter).map((s) => (
              <li key={s.id} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
                <RoomTile share={s} />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-text">Requested from {s.ownerName}</span>
                    <Badge color={STATUS[s.status].color}>{STATUS[s.status].label}</Badge>
                    <OverlapPill share={s} />
                  </div>
                  <p className="mt-1">
                    <Link href={`/faculty/quizzes/${s.requesterQuiz.id}`} className="font-medium text-primary-800 hover:underline">
                      {quizLine(s.requesterQuiz)}
                    </Link>{' '}
                    · {s.seatsRequested} seats · shared with &ldquo;{s.ownerQuiz.title}&rdquo;
                  </p>
                  <p className="text-text">
                    {s.status === 'PENDING'
                      ? `Waiting for ${s.ownerName} to agree to share ${roomLabel(s)}.`
                      : s.status === 'ACCEPTED'
                        ? `${s.ownerName} agreed to share ${roomLabel(s)}.`
                        : s.status === 'DECLINED'
                          ? `${s.ownerName} declined to share ${roomLabel(s)}${s.declineReason ? `: ${s.declineReason}` : '.'}`
                          : `Request for ${roomLabel(s)} closed.`}
                  </p>
                  <p className="tabular-nums text-xs text-text-muted">{when(s)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Modal
        open={confirmAll}
        onOpenChange={(open) => {
          if (!open && !acceptingAll) setConfirmAll(false);
        }}
        title={`Accept all ${pendingIncoming.length} requests?`}
        description="Each faculty member's quiz will share the room with yours at the listed time."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmAll(false)} disabled={acceptingAll}>
              Cancel
            </Button>
            <Button onClick={onAcceptAll} loading={acceptingAll}>
              Accept all
            </Button>
          </>
        }
      >
        <ul className="flex flex-col gap-1 text-sm text-text" data-testid="accept-all-list">
          {pendingIncoming.map((s) => (
            <li key={s.id}>
              <strong>{roomLabel(s)}</strong> — {s.requesterName}, &ldquo;{s.requesterQuiz.title}&rdquo; ({s.seatsRequested} seats), {when(s)}
            </li>
          ))}
        </ul>
      </Modal>

      <Modal
        open={!!declining}
        onOpenChange={(open) => {
          if (!open) setDeclining(null);
        }}
        title="Decline sharing this room?"
        description={declining ? `${declining.requesterName}'s quiz goes back to choosing another room. They will see your reason.` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeclining(null)} disabled={decline.isPending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={onDecline} loading={decline.isPending} disabled={!reason.trim()}>
              Decline
            </Button>
          </>
        }
      >
        <Textarea label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
      </Modal>
    </div>
  );
}
