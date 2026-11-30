'use client';

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, ConfirmationDialog, EmptyState, ErrorState, Input, Modal, Select, SkeletonText } from '@/components/ui';
import { apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/queries/queryKeys';
import { useFaculty } from '@/lib/queries/useFaculty';
import { useSessionInvigilators } from '@/lib/queries/useInvigilationDuties';
import { useAssignInvigilator, useRemoveInvigilator } from '@/lib/mutations/useInvigilationMutations';
import { mapError } from '@/lib/error-mapping';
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

  const facultyQuery = useFaculty({ all: true, status: 'ACTIVE' });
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
      // surfaced below via removeMutation.error, keep the dialog open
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
    const errors: string[] = [];

    for (const [targetRoomId, entry] of bulkSelectedEntries) {
      try {
        await apiFetch<Invigilator>(`/exam-sessions/${session.id}/invigilators`, {
          method: 'POST',
          body: { room_id: targetRoomId, faculty_id: entry.facultyId, role: entry.role },
        });
      } catch (err) {
        const roomLabel = roomById.get(targetRoomId)?.roomNumber ?? targetRoomId;
        errors.push(`Room ${roomLabel}: ${mapError(err).description}`);
      }
    }

    await queryClient.invalidateQueries({ queryKey: queryKeys.examSession(session.id) });
    await queryClient.invalidateQueries({ queryKey: ['exam-sessions', 'invigilators', session.id] });
    setBulkPending(false);

    if (errors.length > 0) {
      setBulkError(errors.join(' '));
    } else {
      setBulkOpen(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {!readOnly && (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={openBulkModal} disabled={session.rooms.length === 0}>
            Bulk Assign
          </Button>
          <Button size="sm" onClick={() => setOpen(true)} disabled={session.rooms.length === 0}>
            Assign Invigilator
          </Button>
        </div>
      )}

      {invigilatorsQuery.isLoading ? (
        <SkeletonText lines={3} />
      ) : invigilatorsQuery.isError ? (
        <ErrorState
          title="Couldn't load invigilators"
          description={mapError(invigilatorsQuery.error).description}
          onRetry={() => invigilatorsQuery.refetch()}
        />
      ) : (invigilatorsQuery.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No invigilators assigned yet"
          description="Assignments made for this session appear here."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {invigilatorsQuery.data!.items.map((inv) => (
            <li key={inv.id} className="flex items-center justify-between gap-3 rounded border border-border px-3 py-2 text-sm">
              <span className="text-text">
                {facultyById.get(inv.facultyId)?.name ?? inv.facultyId} — {roomById.get(inv.roomId)?.roomNumber ?? inv.roomId}
              </span>
              <div className="flex items-center gap-3">
                <span className="text-text-muted">{ROLE_OPTIONS.find((r) => r.value === inv.role)?.label}</span>
                {!readOnly && (
                  <Button size="sm" variant="tertiary" onClick={() => setRemoving(inv)}>
                    Remove
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {removeMutation.isError && (
        <Alert color="danger" title="Couldn't remove invigilator">
          {mapError(removeMutation.error).description}
        </Alert>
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
        description="Assign a faculty member to invigilate a specific room for this session."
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
                        Current: {existingInRoom.map((inv) => facultyById.get(inv.facultyId)?.name ?? inv.facultyId).join(', ')}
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
            ? `"${facultyById.get(removing.facultyId)?.name ?? removing.facultyId}" will no longer be assigned to invigilate ${roomById.get(removing.roomId)?.roomNumber ?? 'this room'}. You can assign a different faculty member afterward.`
            : ''
        }
        confirmLabel="Remove"
        loading={removeMutation.isPending}
        onConfirm={onConfirmRemove}
      />
    </div>
  );
}
