'use client';

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Eye, Mail, Search as SearchIcon, UserPlus, Users, Wand2 } from 'lucide-react';
import { Alert, Badge, Button, ConfirmationDialog, EmptyState, ErrorState, Input, Modal, SearchableSelect, Select, SkeletonText, cn, useToast } from '@/components/ui';
import { floorLabel } from '@/components/rooms/RoomPicker';
import { apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/queries/queryKeys';
import { useInvigilatorCandidates, useSessionInvigilators } from '@/lib/queries/useInvigilationDuties';
import { useAssignInvigilator, useRemoveInvigilator } from '@/lib/mutations/useInvigilationMutations';
import { bulkErrorMessage, mapError } from '@/lib/error-mapping';
import type { ExamSessionDetail, ExamSessionRoom, Invigilator, InvigilatorCandidate, InvigilatorRole } from '@/lib/queries/types';

const ROLE_OPTIONS: { value: InvigilatorRole; label: string }[] = [
  { value: 'LEAD_INVIGILATOR', label: 'Lead Invigilator' },
  { value: 'ASSISTANT_INVIGILATOR', label: 'Assistant Invigilator' },
];
const ROLE_CHIP: Record<InvigilatorRole, { label: string; className: string }> = {
  LEAD_INVIGILATOR: { label: 'Lead', className: 'bg-info-bg text-info-text' },
  ASSISTANT_INVIGILATOR: { label: 'Assistant', className: 'bg-neutral-100 text-text-muted' },
};

/** Room, capacity, then per invigilator: person, role, status, action — shared by the header and every row. */
// The panel sits beside the app sidebar (and the session's section nav), so it is far narrower than the window: the
// four-column table only switches on at 2xl, where the name column still has room. Below that each invigilator is one
// wrapping line (name, role, notice, remove) — never a squeezed grid where the chips land on the avatar.
const ROW_GRID = '2xl:grid-cols-[minmax(140px,1fr)_84px_minmax(0,3fr)]';
const PERSON_GRID = 'flex flex-wrap items-center gap-x-3 gap-y-1 2xl:grid 2xl:grid-cols-[minmax(140px,1fr)_88px_104px_72px]';

function initials(name: string): string {
  const words = name
    .replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() || '?';
}

/** Why a faculty member can't take a room right now, or null if they can. Watching the same room for a shared exam is fine. */
export function unavailableReason(c: InvigilatorCandidate, roomId: string): string | null {
  if (c.assignedRoomId) return c.assignedRoomId === roomId ? 'Already in this room' : 'Already invigilating another room here';
  const clash = c.busy.find((b) => b.roomId !== roomId);
  return clash ? `Busy — ${clash.examSessionName} (${clash.roomLabel})` : null;
}

export interface InvigilatorPanelProps {
  session: ExamSessionDetail;
  /** Faculty-lifecycle-ownership change: ADMIN is now read-only for scheduling data — pass `true` to hide the Assign Invigilator action entirely. */
  readOnly?: boolean;
}

/**
 * "Invigilators" section: one row per allocated room with its capacity and invigilators (avatar, name, department,
 * Lead/Assistant, whether the in-app notice went out or was seen). Unassigned rooms show a dashed "Assign
 * invigilator" slot. The faculty picker lists everyone with whether they are free at this time — someone already
 * invigilating an overlapping exam is shown but can't be picked (BR-031). Bulk assign can auto-fill free faculty.
 */
export function InvigilatorPanel({ session, readOnly = false }: InvigilatorPanelProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [roomId, setRoomId] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [facultySearch, setFacultySearch] = useState('');
  const [role, setRole] = useState<InvigilatorRole>('LEAD_INVIGILATOR');
  const [removing, setRemoving] = useState<Invigilator | null>(null);

  // Bulk-assign modal state: one { facultyId, role } entry per room.
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState<Record<string, { facultyId: string; role: InvigilatorRole }>>({});
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [autoFillNote, setAutoFillNote] = useState<string | null>(null);

  const invigilatorsQuery = useSessionInvigilators(session.id, { all: true });
  const candidatesQuery = useInvigilatorCandidates(session.id, session.rooms.length > 0);
  const assignMutation = useAssignInvigilator(session.id);
  const removeMutation = useRemoveInvigilator(session.id);

  const candidates = useMemo(() => candidatesQuery.data?.items ?? [], [candidatesQuery.data]);
  const candidateById = useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates]);
  const roomById = new Map(session.rooms.map((r) => [r.id, r]));
  const allInvigilators = invigilatorsQuery.data?.items ?? [];
  /** A completed or cancelled exam keeps its invigilators as the record (the API refuses removal too). */
  const sessionOver = session.status === 'COMPLETED' || session.status === 'CANCELLED';
  const coveredRooms = session.rooms.filter((r) => allInvigilators.some((inv) => inv.roomId === r.id)).length;
  const uncovered = session.rooms.length - coveredRooms;

  const nameOf = (inv: Invigilator) => inv.facultyName ?? candidateById.get(inv.facultyId)?.name ?? inv.facultyId;
  const departmentOf = (inv: Invigilator) => inv.facultyDepartment ?? candidateById.get(inv.facultyId)?.department ?? null;

  const pickerList = useMemo(() => {
    const q = facultySearch.trim().toLowerCase();
    const matches = candidates.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.employeeCode.toLowerCase().includes(q) ||
        (c.department?.code ?? '').toLowerCase().includes(q) ||
        c.id === facultyId,
    );
    // Free people first, then the rest (shown, but disabled with the reason).
    return [...matches].sort((a, b) => Number(!!unavailableReason(a, roomId)) - Number(!!unavailableReason(b, roomId)));
  }, [candidates, facultySearch, facultyId, roomId]);
  const freeCount = roomId ? candidates.filter((c) => !unavailableReason(c, roomId)).length : candidates.length;

  /** Opens the assign dialog, with the room already chosen when given (the per-room buttons). */
  function openAssignFor(targetRoomId: string) {
    setRoomId(targetRoomId);
    setFacultyId('');
    setFacultySearch('');
    setRole(allInvigilators.some((inv) => inv.roomId === targetRoomId) ? 'ASSISTANT_INVIGILATOR' : 'LEAD_INVIGILATOR');
    setOpen(true);
  }

  async function onAssign() {
    try {
      await assignMutation.mutateAsync({ room_id: roomId, faculty_id: facultyId, role });
      const room = roomById.get(roomId);
      toast({ title: `${candidateById.get(facultyId)?.name ?? 'Invigilator'} assigned to ${room?.roomNumber ?? 'the room'}`, variant: 'success' });
      setOpen(false);
      setRoomId('');
      setFacultyId('');
      setFacultySearch('');
      setRole('LEAD_INVIGILATOR');
    } catch {
      // surfaced below via assignMutation.error, keep the modal open
    }
  }

  async function onConfirmRemove() {
    if (!removing) return;
    try {
      await removeMutation.mutateAsync(removing.id);
      setRemoving(null);
    } catch {
      // Close the dialog so the reason (e.g. "assign another invigilator first") shows above the room list.
      setRemoving(null);
    }
  }

  function openBulkModal() {
    const initial: Record<string, { facultyId: string; role: InvigilatorRole }> = {};
    for (const r of session.rooms) {
      initial[r.id] = { facultyId: '', role: allInvigilators.some((inv) => inv.roomId === r.id) ? 'ASSISTANT_INVIGILATOR' : 'LEAD_INVIGILATOR' };
    }
    setBulkRows(initial);
    setBulkError(null);
    setAutoFillNote(null);
    setBulkOpen(true);
  }

  /** Puts a free faculty member (alphabetical, one room each) in every room that has nobody yet and nothing picked. */
  function autoFill() {
    const taken = new Set(
      Object.values(bulkRows)
        .map((r) => r.facultyId)
        .filter(Boolean),
    );
    const next = { ...bulkRows };
    let filled = 0;
    const missed: string[] = [];
    for (const room of session.rooms) {
      if (next[room.id]?.facultyId || allInvigilators.some((inv) => inv.roomId === room.id)) continue;
      const pick = candidates.find((c) => !taken.has(c.id) && !unavailableReason(c, room.id));
      if (pick) {
        taken.add(pick.id);
        next[room.id] = { facultyId: pick.id, role: 'LEAD_INVIGILATOR' };
        filled++;
      } else missed.push(room.roomNumber);
    }
    setBulkRows(next);
    setAutoFillNote(
      filled === 0 && missed.length === 0
        ? 'Every room already has an invigilator or a pick.'
        : `${filled} room${filled === 1 ? '' : 's'} filled${missed.length ? ` · no free faculty left for ${missed.join(', ')}` : ''}. Check the picks, then assign.`,
    );
  }

  const bulkSelectedEntries = Object.entries(bulkRows).filter(([, entry]) => !!entry.facultyId);

  async function onBulkAssign() {
    if (bulkSelectedEntries.length === 0) return;
    setBulkPending(true);
    setBulkError(null);
    try {
      // One request for every room: all assigned together or none (fix the named room and send again).
      await apiFetch<Invigilator[]>(`/exam-sessions/${session.id}/invigilators/bulk`, {
        method: 'POST',
        body: {
          assignments: bulkSelectedEntries.map(([targetRoomId, entry]) => ({ room_id: targetRoomId, faculty_id: entry.facultyId, role: entry.role })),
        },
      });
      const stillEmpty = session.rooms.filter((r) => !bulkRows[r.id]?.facultyId && !allInvigilators.some((inv) => inv.roomId === r.id)).length;
      toast({
        title: `${bulkSelectedEntries.length} invigilator${bulkSelectedEntries.length === 1 ? '' : 's'} assigned`,
        description: stillEmpty > 0 ? `${stillEmpty} room${stillEmpty === 1 ? '' : 's'} still without an invigilator.` : undefined,
        variant: 'success',
      });
      setBulkOpen(false);
    } catch (err) {
      setBulkError(bulkErrorMessage(err));
    } finally {
      await queryClient.invalidateQueries({ queryKey: queryKeys.examSession(session.id) });
      await queryClient.invalidateQueries({ queryKey: ['exam-sessions', 'invigilators', session.id] });
      setBulkPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-base font-semibold text-text" data-testid="invigilator-coverage">
            {coveredRooms} / {session.rooms.length} rooms covered
          </p>
          {session.rooms.length > 0 &&
            (uncovered > 0 ? (
              <span className="inline-flex items-center gap-1 rounded bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-text">
                <AlertTriangle size={12} aria-hidden="true" />
                {uncovered} room{uncovered === 1 ? '' : 's'} unassigned
              </span>
            ) : (
              <span className="rounded bg-success-bg px-2 py-0.5 text-xs font-medium text-success-text">Every room covered</span>
            ))}
        </div>
        {!readOnly && !sessionOver && (
          <Button size="sm" onClick={openBulkModal} disabled={session.rooms.length === 0} leadingIcon={<Users size={14} aria-hidden="true" />}>
            Bulk assign invigilators
          </Button>
        )}
      </div>

      {removeMutation.isError && (
        <Alert color="danger" title="Couldn't remove invigilator" dismissible>
          {mapError(removeMutation.error).description}
        </Alert>
      )}

      {invigilatorsQuery.isLoading ? (
        <SkeletonText lines={3} />
      ) : invigilatorsQuery.isError ? (
        <ErrorState
          title="Couldn't load invigilators"
          description={mapError(invigilatorsQuery.error).description}
          onRetry={() => invigilatorsQuery.refetch()}
        />
      ) : session.rooms.length === 0 ? (
        <EmptyState title="No rooms yet" description="Invigilators are assigned per room once rooms are allocated." />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
          <div
            className={cn(
              'hidden gap-4 border-b border-border bg-neutral-50 px-4 py-2.5 text-2xs font-semibold uppercase tracking-wide text-text-muted 2xl:grid',
              ROW_GRID,
            )}
            aria-hidden="true"
          >
            <span>Room</span>
            <span>Capacity</span>
            <span className={PERSON_GRID}>
              <span>Assigned invigilator(s)</span>
              <span>Role</span>
              <span>Status</span>
              <span className="text-right">Actions</span>
            </span>
          </div>
          {allInvigilators.length === 0 && <p className="border-b border-border px-4 py-2 text-xs text-text-muted">No invigilators assigned yet.</p>}
          {session.rooms.map((room) => (
            <RoomRow
              key={room.id}
              room={room}
              invigilators={allInvigilators.filter((inv) => inv.roomId === room.id)}
              readOnly={readOnly}
              sessionOver={sessionOver}
              nameOf={nameOf}
              departmentOf={departmentOf}
              onAssign={() => openAssignFor(room.id)}
              onRemove={(inv) => {
                removeMutation.reset();
                setRemoving(inv);
              }}
            />
          ))}
        </div>
      )}

      <Modal
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            assignMutation.reset();
            setFacultySearch('');
          }
        }}
        title="Assign Invigilator"
        description="Pick a faculty member who is free at this time. In a room shared with another exam, they watch both exams."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={assignMutation.isPending}>
              Cancel
            </Button>
            <Button onClick={onAssign} loading={assignMutation.isPending} disabled={!roomId || !facultyId}>
              Assign
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {assignMutation.isError && (
            <Alert color="danger" title="Couldn't assign invigilator">
              {mapError(assignMutation.error).description}
            </Alert>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Room"
              value={roomId}
              onChange={(e) => {
                setRoomId(e.target.value);
                setFacultyId('');
              }}
              options={[
                { value: '', label: 'Select a room…' },
                ...session.rooms.map((r) => ({ value: r.id, label: `${r.building} · Room ${r.roomNumber}` })),
              ]}
            />
            <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as InvigilatorRole)} options={ROLE_OPTIONS} />
          </div>

          <div className="flex flex-col gap-2">
            <div className="relative">
              <SearchIcon size={15} className="pointer-events-none absolute bottom-2.5 left-2.5 text-text-muted" aria-hidden="true" />
              <Input
                label="Search Faculty"
                value={facultySearch}
                onChange={(e) => setFacultySearch(e.target.value)}
                placeholder="Name, employee code or department…"
                className="pl-8"
              />
            </div>
            <p className="text-xs text-text-muted">
              {roomId ? `${freeCount} free at this time` : 'Pick the room first to see who is free'} · busy faculty are shown but can&apos;t be
              picked.
            </p>
            {candidatesQuery.isLoading ? (
              <SkeletonText lines={3} />
            ) : (
              <div role="radiogroup" aria-label="Faculty" className="max-h-72 overflow-y-auto rounded-md border border-border">
                {pickerList.length === 0 ? (
                  <p className="px-3 py-2 text-sm text-text-muted">No matching faculty found.</p>
                ) : (
                  pickerList.map((c) => {
                    const reason = roomId ? unavailableReason(c, roomId) : null;
                    const checked = facultyId === c.id;
                    return (
                      <label
                        key={c.id}
                        className={cn(
                          'flex items-center gap-3 border-b border-border px-3 py-2 text-sm last:border-b-0',
                          reason ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-neutral-50',
                          checked && 'bg-primary-50',
                        )}
                      >
                        <input
                          type="radio"
                          name="invigilator-faculty"
                          className="h-4 w-4 accent-primary-600"
                          checked={checked}
                          disabled={!!reason || !roomId}
                          onChange={() => setFacultyId(c.id)}
                          aria-label={c.name}
                        />
                        <Avatar name={c.name} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-text">{c.name}</span>
                          <span className="block truncate text-xs text-text-muted">
                            {c.department?.code ?? '—'} · {c.employeeCode}
                          </span>
                        </span>
                        <span className={cn('shrink-0 text-xs', reason ? 'text-warning-text' : 'text-success-text')}>
                          {reason ?? (roomId ? 'Available' : '')}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={bulkOpen}
        onOpenChange={(next) => {
          setBulkOpen(next);
          if (!next) setBulkError(null);
        }}
        title="Bulk Assign Invigilators"
        description="Pick a faculty member and role for each room, or auto-fill the empty rooms with faculty who are free at this time."
        footer={
          <>
            <Button variant="secondary" onClick={() => setBulkOpen(false)} disabled={bulkPending}>
              Cancel
            </Button>
            <Button onClick={onBulkAssign} loading={bulkPending} disabled={bulkSelectedEntries.length === 0}>
              Assign All ({bulkSelectedEntries.length})
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {bulkError && (
            <Alert color="danger" title="Some assignments failed">
              {bulkError}
            </Alert>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={autoFill}
              disabled={candidatesQuery.isLoading}
              leadingIcon={<Wand2 size={14} aria-hidden="true" />}
            >
              Auto-fill free faculty
            </Button>
            {autoFillNote && (
              <p className="text-xs text-text-muted" role="status">
                {autoFillNote}
              </p>
            )}
          </div>

          <div className="flex max-h-80 flex-col gap-3 overflow-y-auto pr-1">
            {session.rooms.map((room) => {
              const row = bulkRows[room.id] ?? { facultyId: '', role: 'LEAD_INVIGILATOR' as InvigilatorRole };
              const existingInRoom = allInvigilators.filter((inv) => inv.roomId === room.id);
              const selectedElsewhere = new Set(
                Object.entries(bulkRows)
                  .filter(([rId, val]) => rId !== room.id && !!val.facultyId)
                  .map(([, val]) => val.facultyId),
              );
              const options = candidates.filter((c) => !selectedElsewhere.has(c.id) || c.id === row.facultyId);

              return (
                <div key={room.id} className="flex flex-col gap-2 rounded border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-text">
                      {room.building} · Room {room.roomNumber}
                    </span>
                    {existingInRoom.length > 0 && <span className="text-xs text-text-muted">Current: {existingInRoom.map(nameOf).join(', ')}</span>}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <SearchableSelect
                      ariaLabel={`Faculty for Room ${room.roomNumber}`}
                      value={row.facultyId}
                      onChange={(v) => setBulkRows((prev) => ({ ...prev, [room.id]: { ...row, facultyId: v } }))}
                      placeholder={options.length === 0 ? 'No faculty left' : 'Skip / choose later…'}
                      searchPlaceholder="Search name, employee code or department…"
                      emptyMessage="No matching faculty."
                      options={[
                        { value: '', label: 'Skip / choose later…' },
                        ...options.map((c) => {
                          const reason = unavailableReason(c, room.id);
                          return {
                            value: c.id,
                            label: `${c.name} (${c.employeeCode})${c.department?.code ? ` · ${c.department.code}` : ''}`,
                            hint: reason ?? undefined,
                            disabled: !!reason,
                          };
                        }),
                      ]}
                    />
                    <Select
                      aria-label={`Role for Room ${room.roomNumber}`}
                      value={row.role}
                      onChange={(e) => setBulkRows((prev) => ({ ...prev, [room.id]: { ...row, role: e.target.value as InvigilatorRole } }))}
                      options={ROLE_OPTIONS}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Modal>

      <ConfirmationDialog
        open={!!removing}
        onOpenChange={(next) => {
          if (!next) {
            setRemoving(null);
            removeMutation.reset();
          }
        }}
        title="Remove invigilator?"
        description={
          removing
            ? `"${nameOf(removing)}" will no longer be assigned to invigilate ${roomById.get(removing.roomId)?.roomNumber ?? 'this room'}.${(removing.sharedWith?.length ?? 0) > 0 ? ` The room is shared, so they are also removed from ${removing.sharedWith!.join(', ')}.` : ''} You can assign a different faculty member afterward.`
            : ''
        }
        confirmLabel="Remove"
        loading={removeMutation.isPending}
        onConfirm={onConfirmRemove}
      />
    </div>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-700 text-2xs font-semibold text-white"
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

function RoomRow({
  room,
  invigilators,
  readOnly,
  sessionOver,
  nameOf,
  departmentOf,
  onAssign,
  onRemove,
}: {
  room: ExamSessionRoom;
  invigilators: Invigilator[];
  readOnly: boolean;
  sessionOver: boolean;
  nameOf: (inv: Invigilator) => string;
  departmentOf: (inv: Invigilator) => { code: string; name: string } | null;
  onAssign: () => void;
  onRemove: (inv: Invigilator) => void;
}) {
  const sharedWith = [...new Set(invigilators.flatMap((inv) => inv.sharedWith ?? []))];
  const canEdit = !readOnly && !sessionOver;
  return (
    <div
      className={cn('grid gap-x-4 gap-y-2 border-b border-border px-4 py-3 last:border-b-0', ROW_GRID)}
      data-testid={`invigilator-room-${room.id}`}
    >
      <div className="min-w-0">
        <p className="tabular-nums text-sm font-semibold text-text">{room.roomNumber}</p>
        <p className="text-xs text-text-muted">
          {room.building} · {floorLabel(room.floor)}
        </p>
        {sharedWith.length > 0 && (
          <Badge color="info" className="mt-1">
            Shared with {sharedWith.join(', ')}
          </Badge>
        )}
      </div>
      <p className="self-center tabular-nums text-xs text-text-muted">{room.capacity} seats</p>
      <div className="min-w-0 self-center">
        {invigilators.length === 0 ? (
          <div className={PERSON_GRID}>
            {canEdit ? (
              <button
                type="button"
                onClick={onAssign}
                className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong px-3 py-2 text-sm font-medium text-text hover:border-primary-500 hover:bg-primary-50 flex-1 2xl:col-span-3"
              >
                <UserPlus size={15} aria-hidden="true" />
                Assign invigilator to {room.roomNumber}
              </button>
            ) : (
              <p className="flex-1 text-sm text-text-muted 2xl:col-span-3">No invigilator yet.</p>
            )}
            <span className="text-right">
              {canEdit && (
                <Button size="sm" onClick={onAssign} aria-label={`Assign to ${room.roomNumber}`}>
                  Assign
                </Button>
              )}
            </span>
          </div>
        ) : (
          <>
            {sharedWith.length > 0 && (
              <p className="mb-1 text-xs text-text-muted">
                This room is shared with another exam at the same time. Invigilators here watch both exams; either exam&rsquo;s faculty can add more.
              </p>
            )}
            <ul className="flex flex-col gap-2">
              {invigilators.map((inv) => {
                const dept = departmentOf(inv);
                const chip = ROLE_CHIP[inv.role];
                return (
                  <li key={inv.id} className={PERSON_GRID}>
                    <span className="flex min-w-0 basis-full items-center gap-2 2xl:basis-auto">
                      <Avatar name={nameOf(inv)} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-text">{nameOf(inv)}</span>
                        <span className="block truncate text-xs text-text-muted">
                          {dept ? dept.name : ''}
                          {(inv.sharedWith?.length ?? 0) > 0 && (
                            <>
                              {dept ? ' · ' : ''}Also covers {inv.sharedWith!.join(', ')}
                            </>
                          )}
                        </span>
                      </span>
                    </span>
                    <span>
                      <span className={cn('whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium', chip.className)}>{chip.label}</span>
                    </span>
                    <span>
                      <NoticeChip state={inv.notification} />
                    </span>
                    <span className="ml-auto text-right 2xl:ml-0">
                      {canEdit && (
                        <Button size="sm" variant="tertiary" className="text-danger-text" onClick={() => onRemove(inv)}>
                          Remove
                        </Button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            {canEdit && (
              <button type="button" onClick={onAssign} className="mt-2 text-xs font-medium text-primary-700 hover:underline">
                Add another
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function NoticeChip({ state }: { state: Invigilator['notification'] }) {
  if (state === 'SEEN')
    return (
      <span
        className="inline-flex items-center gap-1 rounded bg-success-bg px-2 py-0.5 text-xs font-medium text-success-text"
        title="They have read the assignment notice"
      >
        <Eye size={12} aria-hidden="true" />
        Seen
      </span>
    );
  if (state === 'NOTIFIED')
    return (
      <span
        className="inline-flex items-center gap-1 rounded bg-success-bg px-2 py-0.5 text-xs font-medium text-success-text"
        title="The assignment notice was sent"
      >
        <Mail size={12} aria-hidden="true" />
        Notified
      </span>
    );
  return <span className="text-xs text-text-subtle">—</span>;
}
