'use client';

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, ConfirmationDialog, EmptyState, ErrorState, Input, Modal, Select, SkeletonText } from '@/components/ui';
import { apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/queries/queryKeys';
import { useFaculty } from '@/lib/queries/useFaculty';
import { useSessionInvigilators } from '@/lib/queries/useInvigilationDuties';
import { useAssignInvigilator, useRemoveInvigilator } from '@/lib/mutations/useInvigilationMutations';
import { bulkErrorMessage, mapError } from '@/lib/error-mapping';
import type { ExamSessionDetail, Invigilator, InvigilatorRole } from '@/lib/queries/types';

const ROLE_OPTIONS: { value: InvigilatorRole; label: string }[] = [
  { value: 'LEAD_INVIGILATOR', label: 'Lead Invigilator' },
  { value: 'ASSISTANT_INVIGILATOR', label: 'Assistant Invigilator' },
];

export interface InvigilatorPanelProps {
  session: ExamSessionDetail;
  /** Faculty-lifecycle-ownership change: ADMIN is now read-only for scheduling data — pass `true` to hide the Assign Invigilator action entirely. */
  readOnly?: boolean;
}

/**
 * "Invigilators" panel — assigns a faculty member to a room+role via
 * `POST /exam-sessions/{id}/invigilators`, and lists current assignments
 * via `GET /exam-sessions/{id}/invigilators` (ADMIN unscoped / owning
 * FACULTY scoped) — a persisted, reload-safe list, not local component
 * state.
 */
export function InvigilatorPanel({ session, readOnly = false }: InvigilatorPanelProps) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [roomId, setRoomId] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [facultySearch, setFacultySearch] = useState('');
  const [role, setRole] = useState<InvigilatorRole>('LEAD_INVIGILATOR');
  const [removing, setRemoving] = useState<Invigilator | null>(null);

  // Bulk-assign modal state: one { facultyId, role } entry per room.
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkRows, setBulkRows] = useState<Record<string, { facultyId: string; role: InvigilatorRole }>>({});
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // Every active faculty member is only needed to pick one; names of those already assigned come with the duty rows.
  const facultyQuery = useFaculty({ all: true, status: 'ACTIVE', enabled: open || bulkOpen });
  const invigilatorsQuery = useSessionInvigilators(session.id, { all: true });
  const assignMutation = useAssignInvigilator(session.id);
  const removeMutation = useRemoveInvigilator(session.id);

  const facultyById = new Map((facultyQuery.data?.items ?? []).map((f) => [f.id, f]));
  const roomById = new Map(session.rooms.map((r) => [r.id, r]));

  // A faculty member can't invigilate two rooms in the same session
  // (BR-031, faculty double-booking) — hide anyone already assigned here
  // from the picker instead of letting the admin/faculty pick them and
  // hit a 409; removing their assignment (below) makes them selectable
  // again automatically, since this just re-derives from the live list.
  const alreadyAssignedFacultyIds = new Set((invigilatorsQuery.data?.items ?? []).map((inv) => inv.facultyId));
  const assignableFaculty = (facultyQuery.data?.items ?? []).filter((f) => !alreadyAssignedFacultyIds.has(f.id));
  const filteredFaculty = useMemo(() => {
    const q = facultySearch.trim().toLowerCase();
    if (!q) return assignableFaculty;
    return assignableFaculty.filter(
      (f) => f.name.toLowerCase().includes(q) || f.employeeCode.toLowerCase().includes(q) || f.id === facultyId,
    );
  }, [assignableFaculty, facultySearch, facultyId]);

  const allInvigilators = invigilatorsQuery.data?.items ?? [];
  /** A completed or cancelled exam keeps its invigilators as the record (the API refuses removal too). */
  const sessionOver = session.status === 'COMPLETED' || session.status === 'CANCELLED';

  /** Opens the assign dialog with the room already chosen (the per-room "Add invigilator" button). */
  function openAssignFor(targetRoomId: string) {
    setRoomId(targetRoomId);
    setRole(allInvigilators.some((inv) => inv.roomId === targetRoomId) ? 'ASSISTANT_INVIGILATOR' : 'LEAD_INVIGILATOR');
    setOpen(true);
  }

  async function onAssign() {
    try {
      await assignMutation.mutateAsync({ room_id: roomId, faculty_id: facultyId, role });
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
      initial[r.id] = { facultyId: '', role: 'LEAD_INVIGILATOR' };
    }
    setBulkRows(initial);
    setBulkSearch('');
    setBulkError(null);
    setBulkOpen(true);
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
      {!readOnly && (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={openBulkModal} disabled={session.rooms.length === 0}>
            Bulk Assign
          </Button>
          <Button size="sm" onClick={() => { setRoomId(''); setRole('LEAD_INVIGILATOR'); setOpen(true); }} disabled={session.rooms.length === 0}>
            Assign Invigilator
          </Button>
        </div>
      )}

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
        <div className="flex flex-col gap-3">
          {allInvigilators.length === 0 && <p className="text-sm text-text-muted">No invigilators assigned yet.</p>}
          {session.rooms.map((room) => {
            const inRoom = allInvigilators.filter((inv) => inv.roomId === room.id);
            const sharedWith = [...new Set(inRoom.flatMap((inv) => inv.sharedWith ?? []))];
            return (
              <div key={room.id} className="rounded-lg border border-border" data-testid={`invigilator-room-${room.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-neutral-50 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-text">
                      {room.building} · Room {room.roomNumber}
                    </span>
                    {sharedWith.length > 0 && (
                      <Badge color="info">Shared with {sharedWith.join(', ')}</Badge>
                    )}
                  </div>
                  {!readOnly && (
                    <Button size="sm" variant="secondary" onClick={() => openAssignFor(room.id)}>
                      {inRoom.length === 0 ? 'Add invigilator' : 'Add another'}
                    </Button>
                  )}
                </div>
                {sharedWith.length > 0 && (
                  <p className="px-3 pt-2 text-xs text-text-muted">
                    This room is shared with another exam at the same time. Invigilators here watch both exams; either exam&rsquo;s
                    faculty can add more.
                  </p>
                )}
                {inRoom.length === 0 ? (
                  <p className="px-3 py-2 text-sm text-text-muted">No invigilator yet.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-border">
                    {inRoom.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <div className="flex flex-col">
                          <span className="text-text">{inv.facultyName ?? facultyById.get(inv.facultyId)?.name ?? inv.facultyId}</span>
                          {(inv.sharedWith?.length ?? 0) > 0 && (
                            <span className="text-xs text-text-muted">Also covers {inv.sharedWith!.join(', ')}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-text-muted">{ROLE_OPTIONS.find((r) => r.value === inv.role)?.label}</span>
                          {!readOnly && !sessionOver && (
                            <Button size="sm" variant="tertiary" onClick={() => { removeMutation.reset(); setRemoving(inv); }}>
                              Remove
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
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
        description="Assign a faculty member to invigilate a specific room for this session. In a room shared with another exam, they watch both exams."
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
              <div className="flex flex-col gap-1">
                <span>{mapError(assignMutation.error).description}</span>
              </div>
            </Alert>
          )}

          <Select
            label="Room"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            options={[
              { value: '', label: 'Select a room…' },
              ...session.rooms.map((r) => ({ value: r.id, label: `${r.building} · Room ${r.roomNumber}` })),
            ]}
          />
          <div className="flex flex-col gap-2">
            <Input
              label="Search Faculty"
              value={facultySearch}
              onChange={(e) => setFacultySearch(e.target.value)}
              placeholder="Search by name or employee code…"
            />
            <Select
              label="Faculty"
              value={facultyId}
              onChange={(e) => setFacultyId(e.target.value)}
              options={[
                {
                  value: '',
                  label: filteredFaculty.length === 0 ? 'No matching faculty found' : 'Select a faculty member…',
                },
                ...filteredFaculty.map((f) => ({ value: f.id, label: `${f.name} (${f.employeeCode})` })),
              ]}
            />
          </div>
          <Select
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as InvigilatorRole)}
            options={ROLE_OPTIONS}
          />
        </div>
      </Modal>

      <Modal
        open={bulkOpen}
        onOpenChange={(next) => {
          setBulkOpen(next);
          if (!next) setBulkError(null);
        }}
        title="Bulk Assign Invigilators"
        description="Assign a faculty member and role for each room in one go."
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

          <Input
            label="Search Faculty"
            value={bulkSearch}
            onChange={(e) => setBulkSearch(e.target.value)}
            placeholder="Filter faculty by name or employee code…"
          />

          <div className="flex max-h-80 flex-col gap-3 overflow-y-auto pr-1">
            {session.rooms.map((room) => {
              const row = bulkRows[room.id] ?? { facultyId: '', role: 'LEAD_INVIGILATOR' as InvigilatorRole };
              const existingInRoom = (invigilatorsQuery.data?.items ?? []).filter((inv) => inv.roomId === room.id);
              const selectedElsewhere = new Set(
                Object.entries(bulkRows)
                  .filter(([rId, val]) => rId !== room.id && !!val.facultyId)
                  .map(([, val]) => val.facultyId),
              );

              const q = bulkSearch.trim().toLowerCase();
              const options = assignableFaculty.filter((f) => {
                if (selectedElsewhere.has(f.id) && f.id !== row.facultyId) return false;
                if (!q) return true;
                return f.name.toLowerCase().includes(q) || f.employeeCode.toLowerCase().includes(q) || f.id === row.facultyId;
              });

              return (
                <div key={room.id} className="flex flex-col gap-2 rounded border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-text">
                      {room.building} · Room {room.roomNumber}
                    </span>
                    {existingInRoom.length > 0 && (
                      <span className="text-xs text-text-muted">
                        Current: {existingInRoom.map((inv) => inv.facultyName ?? facultyById.get(inv.facultyId)?.name ?? inv.facultyId).join(', ')}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Select
                      aria-label={`Faculty for Room ${room.roomNumber}`}
                      value={row.facultyId}
                      onChange={(e) =>
                        setBulkRows((prev) => ({
                          ...prev,
                          [room.id]: { ...row, facultyId: e.target.value },
                        }))
                      }
                      options={[
                        { value: '', label: options.length === 0 ? 'No matching faculty' : 'Skip / choose later…' },
                        ...options.map((f) => ({ value: f.id, label: `${f.name} (${f.employeeCode})` })),
                      ]}
                    />
                    <Select
                      aria-label={`Role for Room ${room.roomNumber}`}
                      value={row.role}
                      onChange={(e) =>
                        setBulkRows((prev) => ({
                          ...prev,
                          [room.id]: { ...row, role: e.target.value as InvigilatorRole },
                        }))
                      }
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
            ? `"${removing.facultyName ?? facultyById.get(removing.facultyId)?.name ?? removing.facultyId}" will no longer be assigned to invigilate ${roomById.get(removing.roomId)?.roomNumber ?? 'this room'}.${(removing.sharedWith?.length ?? 0) > 0 ? ` The room is shared, so they are also removed from ${removing.sharedWith!.join(', ')}.` : ''} You can assign a different faculty member afterward.`
            : ''
        }
        confirmLabel="Remove"
        loading={removeMutation.isPending}
        onConfirm={onConfirmRemove}
      />
    </div>
  );
}
