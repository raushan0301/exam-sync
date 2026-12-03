'use client';

import { SharedRoomNote } from './SharedRoomNote';
import { Button, Checkbox, SearchableSelect } from '@/components/ui';
import type { AvailableRoomOption, SavedRoomStatus } from '@/lib/queries/types';

export interface RoomPickerProps {
  /** Every room available for this date/time window — the full pool, not just what a strategy happened to pick. */
  allRooms: AvailableRoomOption[];
  totalStudents: number;
  roomIds: string[];
  onChangeRoomIds: (ids: string[]) => void;
  backupRoomId: string;
  onChangeBackupRoomId: (id: string) => void;
  /** What happened to each room saved in the request (from the suggestions response) — names vanished or shrunk rooms. */
  savedRooms?: SavedRoomStatus[];
}

/** Rooms in the request that can no longer be used at all at this time — the request can't be saved until they're removed. */
export function unavailableRoomIds(allRooms: AvailableRoomOption[], roomIds: string[]): string[] {
  const usable = new Set(allRooms.filter((r) => r.capacity > 0).map((r) => r.roomId));
  return roomIds.filter((id) => !usable.has(id));
}

function heldText(saved: SavedRoomStatus): string {
  if (saved.heldBy.length === 0) return '';
  const total = saved.heldBy.reduce((sum, h) => sum + h.seats, 0);
  const names = [...new Set(saved.heldBy.map((h) => h.quizTitle))];
  return `${total} used by ${names.slice(0, 2).join(', ')}${names.length > 2 ? ' and others' : ''}`;
}

/** "B-107 — fully used by DBMS Quiz", "B-107 — blocked at this time: Projector repair", … */
export function unavailableRoomText(saved: SavedRoomStatus | undefined): string {
  if (!saved) return 'A room that is no longer available at this time';
  const name = `${saved.building}-${saved.roomNumber}`;
  switch (saved.state) {
    case 'FULL':
      return `${name} — every seat is now used by other exams (${heldText(saved)})`;
    case 'BLOCKED':
      return `${name} — blocked at this time${saved.reason ? `: ${saved.reason}` : ''}`;
    case 'INACTIVE':
      return `${name} — taken out of use by the admin`;
    case 'NOT_SHARABLE':
      return `${name} — ${saved.reason ?? 'used by another exam at this time'}`;
    default:
      return `${name} — no longer available at this time`;
  }
}

/**
 * The nearest free room not yet in the request: same building first, then the closest floor;
 * among those, the smallest room that covers `seatsNeeded`, else the biggest one.
 */
export function nearestFreeRoom(
  candidates: AvailableRoomOption[],
  near: { building: string; floor: number } | undefined,
  seatsNeeded: number,
): AvailableRoomOption | undefined {
  if (candidates.length === 0) return undefined;
  const distance = (r: AvailableRoomOption) =>
    near ? (r.building === near.building ? 0 : 1000) + Math.abs(r.floor - near.floor) : 0;
  const best = Math.min(...candidates.map(distance));
  const closest = candidates.filter((r) => distance(r) === best);
  const fitting = closest.filter((r) => r.capacity >= seatsNeeded).sort((a, b) => a.capacity - b.capacity);
  return fitting[0] ?? [...closest].sort((a, b) => b.capacity - a.capacity)[0];
}

function roomLabel(r: AvailableRoomOption) {
  return `${r.building} · Room ${r.roomNumber} (capacity ${r.capacity})`;
}

/**
 * Manual room picker shared by the quiz-stage and exam-session-stage
 * room-request panels: a live seats-selected/needed counter, a checklist
 * of the rooms a strategy suggested, a "+ Add another room" dropdown
 * offering EVERY available room (not just the suggested subset) so the
 * faculty can build any combination by hand, and a backup-room dropdown
 * offering any room not already selected as a primary.
 */
/** "40 seats", or "30 seats left · shared, needs Dr A's OK" for a room another faculty's exam uses at this time. */
function seatHint(r: AvailableRoomOption): string {
  if (!r.sharedWith || r.sharedWith.length === 0) return `${r.capacity} seats`;
  const owners = [...new Set(r.sharedWith.filter((h) => h.needsAgreement).map((h) => h.ownerName || 'its faculty'))];
  return `${r.capacity} seats left · shared${owners.length > 0 ? `, needs ${owners.join(' & ')}'s OK` : ''}`;
}

export function RoomPicker({ allRooms, totalStudents, roomIds, onChangeRoomIds, backupRoomId, onChangeBackupRoomId, savedRooms = [] }: RoomPickerProps) {
  const savedById = new Map(savedRooms.map((r) => [r.roomId, r]));
  // A 0-capacity "room" (no active seats) can't hold anyone — exclude it from every picker so it never shows up as a dead-end choice.
  const usableRooms = allRooms.filter((r) => r.capacity > 0);
  const roomsById = new Map(usableRooms.map((r) => [r.roomId, r]));
  const selectedRooms = roomIds.map((id) => roomsById.get(id)).filter((r): r is AvailableRoomOption => !!r);
  // A room kept in the request that is no longer offered for this time (booked, blocked, or every seat held) — shown so it can be removed.
  const missingRoomIds = unavailableRoomIds(allRooms, roomIds);
  const selectedCapacity = selectedRooms.reduce((sum, r) => sum + r.capacity, 0);
  const seated = Math.min(selectedCapacity, totalStudents);
  const remaining = Math.max(0, totalStudents - selectedCapacity);
  const spare = Math.max(0, selectedCapacity - totalStudents);

  const unselectedRooms = usableRooms.filter((r) => !roomIds.includes(r.roomId) && r.roomId !== backupRoomId);
  // Saved rooms that other exams have since taken seats from — still usable, but smaller than when they were saved.
  const shrunk = selectedRooms
    .map((r) => savedById.get(r.roomId))
    .filter((saved): saved is SavedRoomStatus => !!saved && saved.freeSeats < saved.fullSeats && saved.heldBy.length > 0);
  const anchor = shrunk[0] ?? selectedRooms[0] ?? savedRooms[0];
  const suggestion = remaining > 0 ? nearestFreeRoom(unselectedRooms, anchor, remaining) : undefined;
  const backupOptions = usableRooms.filter((r) => !roomIds.includes(r.roomId));

  function toggleRoom(roomId: string) {
    onChangeRoomIds(roomIds.includes(roomId) ? roomIds.filter((id) => id !== roomId) : [...roomIds, roomId]);
  }

  function addRoom(roomId: string) {
    if (!roomId || roomIds.includes(roomId)) return;
    onChangeRoomIds([...roomIds, roomId]);
    if (backupRoomId === roomId) onChangeBackupRoomId('');
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 rounded border border-border bg-surface-muted p-3">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-text">
            {seated} of {totalStudents} students seated
          </span>
          <span className="text-text-muted">{selectedCapacity} seat{selectedCapacity === 1 ? '' : 's'} selected across {roomIds.length} room{roomIds.length === 1 ? '' : 's'}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
          <div
            className={`h-full rounded-full ${remaining === 0 ? 'bg-success-600' : 'bg-primary-600'}`}
            style={{ width: `${totalStudents === 0 ? 0 : Math.min(100, (seated / totalStudents) * 100)}%` }}
          />
        </div>
        {remaining > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-danger-text">
              {remaining} student{remaining === 1 ? '' : 's'} still need a seat
              {shrunk.length > 0 ? ' — some of your rooms now have fewer free seats than when you saved them' : ''} — add another room.
            </p>
            {suggestion && (
              <Button size="sm" variant="secondary" onClick={() => addRoom(suggestion.roomId)} data-testid="add-nearest-room">
                Add nearest free room: {suggestion.building}-{suggestion.roomNumber} ({suggestion.capacity} seats)
              </Button>
            )}
          </div>
        ) : spare > 0 ? (
          <p className="text-xs text-text-muted">{spare} spare seat{spare === 1 ? '' : 's'} in the current selection.</p>
        ) : (
          <p className="text-xs text-success-text">Every student has a seat.</p>
        )}
      </div>

      <div className="flex flex-col gap-2 rounded border border-border p-3">
        <p className="text-xs font-medium text-text-muted">Rooms in this request — untick to remove.</p>
        {selectedRooms.length === 0 && missingRoomIds.length === 0 ? (
          <p className="text-sm text-text-muted">No rooms selected yet.</p>
        ) : (
          <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
            {selectedRooms.map((r) => (
              <li key={r.roomId}>
                <Checkbox label={roomLabel(r)} checked onChange={() => toggleRoom(r.roomId)} />
                <ShrunkNote saved={savedById.get(r.roomId)} short={remaining > 0} />
                <SharedRoomNote sharedWith={r.sharedWith} left={r.capacity} className="pl-7 text-xs text-info-text" />
              </li>
            ))}
            {missingRoomIds.map((id) => (
              <li key={id} data-testid="unavailable-room">
                <Checkbox label={`${unavailableRoomText(savedById.get(id))} — untick to remove it`} checked onChange={() => toggleRoom(id)} />
              </li>
            ))}
          </ul>
        )}

        {unselectedRooms.length > 0 && (
          <SearchableSelect
            label="Add another room"
            value=""
            onChange={addRoom}
            placeholder={`Choose from all ${usableRooms.length} available rooms…`}
            searchPlaceholder="Search by building or room number…"
            options={unselectedRooms.map((r) => ({ value: r.roomId, label: `Room ${r.roomNumber}`, group: r.building, hint: seatHint(r) }))}
          />
        )}
      </div>

      <SearchableSelect
        label="Backup room (optional)"
        description="A fallback the admin can swap in if a primary room falls through."
        value={backupRoomId}
        onChange={onChangeBackupRoomId}
        placeholder="No backup room"
        searchPlaceholder="Search by building or room number…"
        options={[
          { value: '', label: 'No backup room' },
          ...backupOptions.map((r) => ({ value: r.roomId, label: `Room ${r.roomNumber}`, group: r.building, hint: seatHint(r) })),
        ]}
      />
    </div>
  );
}

/**
 * "B-107 — only 3 of its 42 seats are free (39 used by DBMS Quiz)": shown while the request is short of seats, for a
 * saved room other exams use seats in — that's why it holds fewer students than it could.
 */
function ShrunkNote({ saved, short }: { saved: SavedRoomStatus | undefined; short: boolean }) {
  if (!short || !saved || saved.heldBy.length === 0 || saved.freeSeats >= saved.fullSeats) return null;
  return (
    <p className="pl-7 text-xs text-warning-text" data-testid="shrunk-room">
      {saved.building}-{saved.roomNumber} — only {saved.freeSeats} of its {saved.fullSeats} seats are free ({heldText(saved)}).
    </p>
  );
}
