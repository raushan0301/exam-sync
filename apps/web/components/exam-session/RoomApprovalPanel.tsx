'use client';

import { useEffect, useState } from 'react';
import { AlertOctagon, CheckCircle2 } from 'lucide-react';
import { Card, Button, Alert, Checkbox, SkeletonText, ErrorState, Textarea, Modal } from '@/components/ui';
import { HeaderChip, SectionCard } from './SectionCard';
import { SeatsFreeLine } from '@/components/rooms/SeatsFreeLine';
import { SharedRoomNote } from '@/components/rooms/SharedRoomNote';
import { useRoomAvailabilityPreview } from '@/lib/queries/useRoomAvailabilityPreview';
import { useAllocateRooms, useRejectRoomRequest } from '@/lib/mutations/useRoomAllocationMutations';
import { mapError } from '@/lib/error-mapping';
import type { ExamSessionDetail } from '@/lib/queries/types';

export interface RoomApprovalPanelProps {
  session: ExamSessionDetail;
}

/**
 * Admin review screen for a pending room request (session status
 * ROOM_ALLOCATION): shows live availability for every requested + backup
 * room (`GET .../rooms/preview`), lets the admin swap in an alternative
 * for anything unavailable, then approve (`POST .../rooms/allocate`,
 * finalizing the exact room set) or reject with a reason (`POST
 * .../rooms/reject`, sending it back to the faculty).
 */
export function RoomApprovalPanel({ session }: RoomApprovalPanelProps) {
  const enabled = session.status === 'ROOM_ALLOCATION';
  const previewQuery = useRoomAvailabilityPreview(session.id, enabled);
  const allocateMutation = useAllocateRooms(session.id);
  const rejectMutation = useRejectRoomRequest(session.id);

  const [finalRoomIds, setFinalRoomIds] = useState<string[]>([]);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  useEffect(() => {
    if (!previewQuery.data) return;
    const defaults = previewQuery.data.requestedRooms.filter((r) => r.available).map((r) => r.roomId);
    setFinalRoomIds(defaults);
  }, [previewQuery.data]);

  function toggle(roomId: string) {
    setFinalRoomIds((prev) => (prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId]));
  }

  async function onApprove() {
    try {
      await allocateMutation.mutateAsync({ room_ids: finalRoomIds });
    } catch {
      // surfaced below
    }
  }

  async function onReject() {
    try {
      await rejectMutation.mutateAsync(rejectReason);
      setRejectOpen(false);
      setRejectReason('');
    } catch {
      // keep the dialog open, surfaced via rejectMutation.error
    }
  }

  if (!enabled) return null;

  if (previewQuery.isLoading) {
    return (
      <Card padding="dense">
        <SkeletonText lines={4} />
      </Card>
    );
  }

  if (previewQuery.isError) {
    const mapped = mapError(previewQuery.error);
    return <ErrorState title="Couldn't load room availability" description={mapped.description} onRetry={() => previewQuery.refetch()} />;
  }

  const data = previewQuery.data;
  if (!data) return null;

  // Waiting for another teacher to agree to share is not "unavailable": nothing to swap, it just isn't decided yet.
  const isGone = (r: (typeof data.requestedRooms)[number]) => !r.available && !r.needsAgreement;
  const waitingRooms = [...data.requestedRooms, ...(data.backupRoom ? [data.backupRoom] : [])].filter((r) => !r.available && r.needsAgreement);
  const waitingNames = [
    ...new Set(waitingRooms.flatMap((r) => (r.sharedWith ?? []).filter((h) => h.needsAgreement).map((h) => h.ownerName || 'the other teacher'))),
  ];
  const anyUnavailable = data.requestedRooms.some(isGone);
  const unavailableCount = data.requestedRooms.filter(isGone).length + (data.backupRoom && isGone(data.backupRoom) ? 1 : 0);
  const rowsById = new Map([...data.requestedRooms, ...(data.backupRoom ? [data.backupRoom] : [])].map((r) => [r.roomId, r]));
  // Seats the admin is about to approve: free seats when known (shared rooms), else the room's capacity.
  const swapSeats = new Map(data.requestedRooms.flatMap((r) => (r.alternatives ?? []).map((alt) => [alt.roomId, alt.capacity] as const)));
  const approvedSeats = finalRoomIds.reduce((sum, id) => {
    const row = rowsById.get(id);
    return sum + (row ? (row.freeSeats ?? row.capacity) : (swapSeats.get(id) ?? 0));
  }, 0);
  const students = data.totalStudents;
  // A requested room still waits for a teacher and nothing replaced it: approving would leave students without a seat.
  const stillWaiting = data.requestedRooms.some((r) => !r.available && r.needsAgreement) && students !== undefined && approvedSeats < students;
  const enoughSeats = students === undefined || approvedSeats >= students;
  const roomText = (r: (typeof data.requestedRooms)[number]) =>
    `${r.roomNumber} (${r.freeSeats ?? r.capacity}${r.freeSeats !== undefined && r.fullSeats !== undefined && r.freeSeats < r.fullSeats ? ' free' : ''})`;

  return (
    <SectionCard title="Pending your approval" aside={<HeaderChip tone="warning">Awaiting review</HeaderChip>}>
      <div className="flex flex-col gap-4">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[12px] font-semibold uppercase tracking-wide text-text-muted">Requester</dt>
            <dd className="mt-0.5 font-semibold text-text">{data.requesterName ?? 'Session faculty'}</dd>
          </div>
          <div>
            <dt className="text-[12px] font-semibold uppercase tracking-wide text-text-muted">Capacity vs students</dt>
            <dd
              className={`mt-0.5 font-mono font-semibold ${enoughSeats ? 'text-success-text' : 'text-danger-text'}`}
              data-testid="capacity-vs-students"
            >
              {approvedSeats} seats{students !== undefined ? ` / ${students} students` : ''}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-[12px] font-semibold uppercase tracking-wide text-text-muted">Requested rooms</dt>
            <dd className="mt-0.5 font-mono text-xs text-text">
              {data.requestedRooms.map(roomText).join(', ')}
              {data.backupRoom ? ` · Backup: ${data.backupRoom.roomNumber}` : ''}
              {data.strategy ? <span className="font-sans text-text-muted"> · {strategyLabel(data.strategy)} plan</span> : null}
            </dd>
          </div>
        </dl>

        {waitingRooms.length > 0 && (
          <Alert color="warning" title={`Waiting for ${waitingNames.join(' and ')} to agree to share ${waitingRooms.map((r) => r.roomNumber).join(', ')}`}>
            Another exam uses {waitingRooms.length === 1 ? 'this room' : 'these rooms'} at the same time. You can approve once they agree{waitingRooms.some((r) => (r.alternatives ?? []).length > 0) ? ', or swap in another room now' : ''}.
          </Alert>
        )}

        {anyUnavailable ? (
          <p className="flex items-center gap-2 text-xs font-medium text-danger-text">
            <AlertOctagon size={14} aria-hidden="true" />
            {unavailableCount} room{unavailableCount === 1 ? ' is' : 's are'} no longer available — unticked below; swap in an alternative before
            approving.
          </p>
        ) : waitingRooms.length > 0 ? null : (
          <p className="flex items-center gap-2 text-xs font-medium text-success-text">
            <CheckCircle2 size={14} aria-hidden="true" />
            No room conflicts detected
          </p>
        )}

        <ul className="flex flex-col gap-2" aria-label="Rooms to approve">
          {data.requestedRooms.map((r) => (
            <li key={r.roomId} className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <Checkbox
                  label={`${r.building} · Room ${r.roomNumber} (capacity ${r.capacity})`}
                  checked={finalRoomIds.includes(r.roomId)}
                  onChange={() => toggle(r.roomId)}
                  disabled={!r.available && !!r.needsAgreement}
                />
                <span
                  className={`shrink-0 text-xs font-medium ${r.available ? 'text-success-text' : r.needsAgreement ? 'text-warning-text' : 'text-danger-text'}`}
                >
                  {r.available ? 'Available' : r.needsAgreement ? 'Waiting' : 'Unavailable'}
                </span>
              </div>
              <SeatsFreeLine row={r} className="pl-7" />
              <SharedRoomNote sharedWith={r.sharedWith} className="pl-7 text-xs text-info-text" />
              {!r.available && (
                <div className="pl-7 text-xs text-text-muted">
                  {!r.needsAgreement && <p>{r.reason}</p>}
                  {r.alternatives && r.alternatives.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      <span>Swap in:</span>
                      {r.alternatives.map((alt) => (
                        <button
                          key={alt.roomId}
                          type="button"
                          aria-pressed={finalRoomIds.includes(alt.roomId)}
                          className={`rounded border px-2 py-0.5 text-text hover:border-primary-600 ${finalRoomIds.includes(alt.roomId) ? 'border-primary-600 bg-primary-50 font-semibold' : 'border-border'}`}
                          onClick={() => {
                            // One stand-in per room; pressing it again takes it back.
                            const others = new Set((r.alternatives ?? []).map((a) => a.roomId));
                            setFinalRoomIds((prev) => {
                              const rest = prev.filter((id) => id !== r.roomId && !others.has(id));
                              return prev.includes(alt.roomId) ? rest : [...rest, alt.roomId];
                            });
                          }}
                        >
                          {alt.building} {alt.roomNumber} ({alt.capacity})
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>

        {data.backupRoom && (
          <div className="rounded border border-border p-2">
            <p className="text-xs font-medium text-text-muted">Backup room (faculty-nominated)</p>
            <div className="mt-1 flex items-center justify-between">
              <Checkbox
                label={`${data.backupRoom.building} · Room ${data.backupRoom.roomNumber} (capacity ${data.backupRoom.capacity})`}
                checked={finalRoomIds.includes(data.backupRoom.roomId)}
                onChange={() => toggle(data.backupRoom!.roomId)}
                disabled={!data.backupRoom.available}
              />
              <span
                className={`text-xs ${data.backupRoom.available ? 'text-success-text' : data.backupRoom.needsAgreement ? 'text-warning-text' : 'text-danger-text'}`}
              >
                {data.backupRoom.available ? 'Available' : data.backupRoom.needsAgreement ? 'Waiting' : 'Unavailable'}
              </span>
            </div>
            <p className="mt-1 text-xs text-text-muted">Uncheck above to drop the backup room from this approval entirely.</p>
          </div>
        )}

        {allocateMutation.isError && (
          <Alert color="danger" title="Couldn't approve room allocation">
            {mapError(allocateMutation.error).description}
          </Alert>
        )}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="secondary" onClick={() => setRejectOpen(true)} disabled={allocateMutation.isPending}>
            Send back
          </Button>
          <Button onClick={onApprove} loading={allocateMutation.isPending} disabled={finalRoomIds.length === 0 || stillWaiting}>
            Approve allocation
          </Button>
        </div>
      </div>

      <Modal
        open={rejectOpen}
        onOpenChange={(next) => {
          setRejectOpen(next);
          if (!next) rejectMutation.reset();
        }}
        title="Send back the room request"
        description="The faculty gets the request back to change and resend. They'll see your reason."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)} disabled={rejectMutation.isPending}>
              Cancel
            </Button>
            <Button onClick={onReject} loading={rejectMutation.isPending} disabled={!rejectReason.trim()}>
              Send back to faculty
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {rejectMutation.isError && (
            <Alert color="danger" title="Couldn't send the request back">
              {mapError(rejectMutation.error).description}
            </Alert>
          )}
          <Textarea
            label="Reason"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g. Lab C-301 has scheduled projector maintenance."
            required
          />
        </div>
      </Modal>
    </SectionCard>
  );
}

function strategyLabel(strategy: string): string {
  switch (strategy) {
    case 'FEWEST_ROOMS':
      return 'Fewest Classes';
    case 'SEQUENTIAL':
      return 'Sequential (Adjacent Rooms)';
    case 'BALANCED_SPREAD':
      return 'Balanced Spread';
    default:
      return strategy;
  }
}
