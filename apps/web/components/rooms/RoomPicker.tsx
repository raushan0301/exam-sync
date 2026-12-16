'use client';

import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ShareRoomSection } from './ShareRoomSection';
import { SharedRoomNote } from './SharedRoomNote';
import { Button, Checkbox, SearchableSelect } from '@/components/ui';
import { roomLabel } from '@/lib/room-labels';
import type { AvailableRoomOption, ClosedRoom, SavedRoomStatus } from '@/lib/queries/types';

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
  /** Rooms the chosen plan suggests — shown as unticked cards next to the request's own rooms. */
  suggestedRoomIds?: string[];
  /** Rooms other exams use at this time that can't be shared any more — listed with the reason. */
  closedRooms?: ClosedRoom[];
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
  const name = roomLabel(saved);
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
  const distance = (r: AvailableRoomOption) => (near ? (r.building === near.building ? 0 : 1000) + Math.abs(r.floor - near.floor) : 0);
  const best = Math.min(...candidates.map(distance));
  const closest = candidates.filter((r) => distance(r) === best);
  const fitting = closest.filter((r) => r.capacity >= seatsNeeded).sort((a, b) => a.capacity - b.capacity);
  return fitting[0] ?? [...closest].sort((a, b) => b.capacity - a.capacity)[0];
}

/** Full seats of the room: what is free for this request plus what other exams hold at this time. */
function fullCapacity(r: AvailableRoomOption): number {
  return r.capacity + (r.sharedWith ?? []).reduce((sum, h) => sum + h.seats, 0);
}

/** "40 seats", or "30 seats left · shared, needs Dr A's OK" for a room another faculty's exam uses at this time. */
function seatHint(r: AvailableRoomOption): string {
  if (!r.sharedWith || r.sharedWith.length === 0) return `${r.capacity} seats`;
  const owners = [...new Set(r.sharedWith.filter((h) => h.needsAgreement).map((h) => h.ownerName || 'its faculty'))];
  return `${r.capacity} seats left · shared${owners.length > 0 ? `, needs ${owners.join(' & ')}'s OK` : ''}`;
}

/**
 * Manual room picker shared by the quiz-stage and exam-session-stage room-request panels: a capacity meter
 * ("182 students need seats · 160 of 182 covered", green once everyone has a seat), the rooms as cards with a
 * checkbox (the request's rooms plus whatever the chosen plan suggests), a "+ Add another room" search over EVERY
 * available room, and an optional backup room.
 */
export function RoomPicker({
  allRooms,
  totalStudents,
  roomIds,
  onChangeRoomIds,
  backupRoomId,
  onChangeBackupRoomId,
  savedRooms = [],
  suggestedRoomIds = [],
  closedRooms = [],
}: RoomPickerProps) {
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
  const percent = totalStudents === 0 ? 0 : Math.min(100, Math.round((seated / totalStudents) * 100));

  // Cards: the request's rooms first, then the plan's other suggestions (unticked) so they are one click away.
  const cardRooms = [
    ...selectedRooms,
    ...suggestedRoomIds
      .filter((id) => !roomIds.includes(id) && id !== backupRoomId)
      .map((id) => roomsById.get(id))
      .filter((r): r is AvailableRoomOption => !!r),
  ];
  const cardIds = new Set(cardRooms.map((r) => r.roomId));
  const unselectedRooms = usableRooms.filter((r) => !roomIds.includes(r.roomId) && r.roomId !== backupRoomId);
  const searchableRooms = unselectedRooms.filter((r) => !cardIds.has(r.roomId));
  // Saved rooms that other exams have since taken seats from — still usable, but smaller than when they were saved.
  const shrunk = selectedRooms
    .map((r) => savedById.get(r.roomId))
    .filter((saved): saved is SavedRoomStatus => !!saved && saved.freeSeats < saved.fullSeats && saved.heldBy.length > 0);
  const anchor = shrunk[0] ?? selectedRooms[0] ?? savedRooms[0];
  // A room nobody has to agree to first; a shared one only when there is no other.
  const unshared = unselectedRooms.filter((r) => !(r.sharedWith ?? []).some((h) => h.needsAgreement));
  const suggestion = remaining > 0 ? nearestFreeRoom(unshared.length > 0 ? unshared : unselectedRooms, anchor, remaining) : undefined;
  const backupOptions = usableRooms.filter((r) => !roomIds.includes(r.roomId));

  function toggleRoom(roomId: string) {
    onChangeRoomIds(roomIds.includes(roomId) ? roomIds.filter((id) => id !== roomId) : [...roomIds, roomId]);
  }

  function addRoom(roomId: string) {
    if (!roomId || roomIds.includes(roomId)) return;
    onChangeRoomIds([...roomIds, roomId]);
    if (backupRoomId === roomId) onChangeBackupRoomId('');
  }

  /** Use a shared room for the students it can seat: rooms that are then not needed any more leave the request. */
  function shareRoom(roomId: string) {
    const byId = new Map(usableRooms.map((r) => [r.roomId, r]));
    let seats = byId.get(roomId)?.capacity ?? 0;
    const kept = roomIds.filter((id) => {
      const capacity = byId.get(id)?.capacity;
      if (capacity === undefined) return true; // unavailable: stays visible until the person unticks it
      const needed = totalStudents === 0 || seats < totalStudents;
      if (needed) seats += capacity;
      return needed;
    });
    onChangeRoomIds([...kept, roomId]);
    if (backupRoomId === roomId) onChangeBackupRoomId('');
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-neutral-50 p-4" data-testid="capacity-meter">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="font-semibold text-text">
            {totalStudents} student{totalStudents === 1 ? '' : 's'} need seats · {seated} of {totalStudents} covered
          </span>
          <span className={`tabular-nums text-xs ${remaining === 0 ? 'text-success-text' : 'text-text-muted'}`}>{percent}%</span>
        </div>
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-neutral-200"
          role="progressbar"
          aria-label="Students covered by the selected rooms"
          aria-valuemin={0}
          aria-valuemax={totalStudents}
          aria-valuenow={seated}
        >
          <div
            className={`h-full rounded-full transition-all ${remaining === 0 ? 'bg-success-text' : 'bg-primary-600'}`}
            style={{ width: `${percent}%` }}
          />
        </div>
        <p className="text-xs text-text-muted">
          {selectedCapacity} seat{selectedCapacity === 1 ? '' : 's'} selected across {roomIds.length} room{roomIds.length === 1 ? '' : 's'}
          {remaining === 0 && spare > 0 ? ` · ${spare} spare seat${spare === 1 ? '' : 's'} in the current selection.` : ''}
          {remaining === 0 && spare === 0 && totalStudents > 0 ? ' · Every student has a seat.' : ''}
        </p>
      </div>

      {remaining > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-border bg-warning-bg px-4 py-3 text-sm text-warning-text">
          <p className="flex items-start gap-2">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-medium">
                {remaining} student{remaining === 1 ? '' : 's'} still need a seat
              </span>
              {shrunk.length > 0 ? ' — some of your rooms now have fewer free seats than when you saved them' : ''} — add another room.
            </span>
          </p>
          {suggestion && (
            <Button size="sm" variant="secondary" onClick={() => addRoom(suggestion.roomId)} data-testid="add-nearest-room">
              Add nearest free room: {roomLabel(suggestion)} ({suggestion.capacity} seats)
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">Rooms in this request</p>
        {cardRooms.length === 0 && missingRoomIds.length === 0 ? (
          <p className="text-sm text-text-muted">No rooms selected yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {cardRooms.map((r) => (
              <RoomCard
                key={r.roomId}
                room={r}
                checked={roomIds.includes(r.roomId)}
                onToggle={() => toggleRoom(r.roomId)}
                extra={
                  <>
                    <ShrunkNote saved={savedById.get(r.roomId)} short={remaining > 0} />
                    <SharedRoomNote sharedWith={r.sharedWith} left={r.capacity} className="text-xs text-info-text" />
                  </>
                }
              />
            ))}
            {missingRoomIds.map((id) => (
              <li
                key={id}
                data-testid="unavailable-room"
                className="rounded-lg border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-text"
              >
                <Checkbox label={`${unavailableRoomText(savedById.get(id))} — untick to remove it`} checked onChange={() => toggleRoom(id)} />
              </li>
            ))}
          </ul>
        )}

        {searchableRooms.length > 0 && (
          <SearchableSelect
            label="Add another room"
            value=""
            onChange={addRoom}
            placeholder={`Choose from all ${usableRooms.length} available rooms…`}
            searchPlaceholder="Search by building or room number…"
            options={searchableRooms.map((r) => ({ value: r.roomId, label: `Room ${r.roomNumber}`, group: r.building, hint: seatHint(r) }))}
          />
        )}
      </div>

      <ShareRoomSection
        rooms={searchableRooms.filter((r) => (r.sharedWith ?? []).length > 0)}
        closedRooms={closedRooms.filter((r) => !roomIds.includes(r.roomId))}
        onAdd={shareRoom}
      />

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

/** One room as a selectable card: code, where it is, its size, seats free for this request, and who else uses it. */
function RoomCard({ room, checked, onToggle, extra }: { room: AvailableRoomOption; checked: boolean; onToggle: () => void; extra?: ReactNode }) {
  const full = fullCapacity(room);
  const usedByOthers = full - room.capacity;
  const sharedTitles = [...new Set((room.sharedWith ?? []).map((h) => h.quizTitle))];
  return (
    <li>
      <label
        className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 text-sm transition-colors ${
          checked ? 'border-primary-400 bg-primary-50' : 'border-border bg-surface hover:bg-neutral-50'
        }`}
      >
        <input
          type="checkbox"
          className="mt-1 h-4 w-4 accent-primary-600"
          checked={checked}
          onChange={onToggle}
          aria-label={`${room.building} · Room ${room.roomNumber} (capacity ${full})`}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="tabular-nums text-base font-semibold text-text">{room.roomNumber}</span>
              <span className="text-xs text-text-muted">
                {room.building} · {floorLabel(room.floor)}
              </span>
            </span>
            <span className="tabular-nums text-sm font-semibold text-success-text">{room.capacity} free</span>
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
            <span>
              Capacity: <span className="font-semibold text-text">{full}</span>
            </span>
            {sharedTitles.length > 0 && (
              <span className="rounded-sm bg-info-bg px-1.5 py-0.5 font-medium text-info-text">
                Shared with: {sharedTitles.slice(0, 2).join(', ')}
                {sharedTitles.length > 2 ? ' and others' : ''} ({usedByOthers} seat{usedByOthers === 1 ? '' : 's'} used)
              </span>
            )}
          </span>
          {extra}
        </span>
      </label>
    </li>
  );
}

/** "Ground floor", "1st floor", "2nd floor", … */
export function floorLabel(floor: number): string {
  if (floor === 0) return 'Ground floor';
  if (floor < 0) return `Basement ${-floor}`;
  const mod100 = floor % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][floor % 10] ?? 'th');
  return `${floor}${suffix} floor`;
}

/**
 * "B-107 — only 3 of its 42 seats are free (39 used by DBMS Quiz)": shown while the request is short of seats, for a
 * saved room other exams use seats in — that's why it holds fewer students than it could.
 */
function ShrunkNote({ saved, short }: { saved: SavedRoomStatus | undefined; short: boolean }) {
  if (!short || !saved || saved.heldBy.length === 0 || saved.freeSeats >= saved.fullSeats) return null;
  return (
    <p className="text-xs text-warning-text" data-testid="shrunk-room">
      {roomLabel(saved)} — only {saved.freeSeats} of its {saved.fullSeats} seats are free ({heldText(saved)}).
    </p>
  );
}
