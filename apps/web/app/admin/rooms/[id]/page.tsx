'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Accessibility, ArrowLeft, Ban, CalendarDays, DoorOpen, Pencil, Plus, Wrench } from 'lucide-react';
import { Alert, Button, ConfirmationDialog, ErrorState, Skeleton, SkeletonText } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { RoomFormModal } from '@/components/admin/RoomFormModal';
import { Box, Chip, Label, StatusChip, hhmm, longDate, outlineBtn, solidBtn } from '@/components/admin/AdminBits';
import { useRoom, useRoomExams } from '@/lib/queries/useRooms';
import { useRoomSeats } from '@/lib/queries/useRoomSeats';
import { useRoomAvailabilityBlocks } from '@/lib/queries/useRoomAvailabilityBlocks';
import { useCreateAvailabilityBlock, useUpdateRoom, useUpdateRoomSeat } from '@/lib/mutations/useRoomMutations';
import { mapError } from '@/lib/error-mapping';
import { floorLabel } from '@/lib/room-labels';
import { examToday } from '@/lib/student-exams';
import { seatName } from '@/lib/seat-name';
import { outOfUseLabel, SEAT_INACTIVE_REASONS, type SeatInactiveReason } from '@/lib/seat-out-of-use';
import { useNow } from '@/lib/useNow';
import type { AvailabilityBlock, RoomSeat } from '@/lib/queries/types';

const REASONS = ['Maintenance', 'Reserved by another department', 'Event', 'Cleaning', 'Other'];

function Stat({ label, value, sub }: { label: string; value: number | string; sub: string }) {
  return (
    <Box className="p-4 md:p-5">
      <Label>{label}</Label>
      <p className="mt-2 tabular-nums text-[28px] font-semibold leading-none text-text">{value}</p>
      <p className="mt-2 text-xs text-text-muted">{sub}</p>
    </Box>
  );
}

function SeatTile({ seat, selected, onClick }: { seat: RoomSeat; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      title={seat.isActive ? seatName(seat.rowIndex, seat.colIndex) : `${seatName(seat.rowIndex, seat.colIndex)} — ${outOfUseLabel(seat.inactiveReason)}`}
      style={seat.isActive ? undefined : { backgroundImage: 'repeating-linear-gradient(135deg, #f3f4f6 0 6px, #e5e7eb 6px 12px)' }}
      aria-label={`${seatName(seat.rowIndex, seat.colIndex)}${seat.isActive ? '' : `, out of use: ${outOfUseLabel(seat.inactiveReason)}`}${seat.isAccessible ? ', accessible' : ''}`}
      className={cn(
        'flex h-11 min-w-0 flex-col items-center justify-center rounded-md border text-[12px] font-medium transition-colors sm:h-12',
        !seat.isActive
          ? 'border-neutral-300 text-text-subtle'
          : seat.isAccessible
            ? 'border-primary-800 bg-primary-50 text-primary-900'
            : 'border-border bg-surface text-text hover:border-primary-500',
        selected && 'ring-2 ring-primary-500 ring-offset-1',
      )}
    >
      {!seat.isActive ? (
        <>
          <Ban size={13} aria-hidden="true" />
          <span className="mt-0.5 hidden text-[10px] leading-none sm:block">{outOfUseLabel(seat.inactiveReason)}</span>
        </>
      ) : seat.isAccessible ? (
        <Accessibility size={14} aria-hidden="true" />
      ) : null}
    </button>
  );
}

function SeatMapCard({ roomId, rows, columns }: { roomId: string; rows: number; columns: number }) {
  const seatsQuery = useRoomSeats(roomId);
  const update = useUpdateRoomSeat(roomId);
  const [selected, setSelected] = useState<string | null>(null);
  const seats = seatsQuery.data ?? [];
  const byPos = new Map(seats.map((s) => [`${s.rowIndex}:${s.colIndex}`, s]));
  const seat = seats.find((s) => s.id === selected) ?? null;

  async function toggle(field: 'is_active' | 'is_accessible') {
    if (!seat) return;
    try {
      await update.mutateAsync({ seatId: seat.id, [field]: field === 'is_active' ? !seat.isActive : !seat.isAccessible });
    } catch {
      // shown below
    }
  }

  /** Takes the seat out of use for `reason`, or changes the reason of a seat already out of use. */
  async function setOutOfUse(reason: SeatInactiveReason) {
    if (!seat) return;
    try {
      await update.mutateAsync({ seatId: seat.id, ...(seat.isActive ? { is_active: false } : {}), inactive_reason: reason });
    } catch {
      // shown below
    }
  }

  return (
    <Box className="min-w-0 p-4 md:p-5" testId="room-seat-map">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-text">Seat map</h2>
          <p className="text-sm text-text-muted">Click a seat to take it out of use (damaged, maintenance…) or mark it accessible</p>
        </div>
        <span className="rounded bg-neutral-100 px-2 py-1 tabular-nums text-xs text-text">
          {rows} × {columns} grid
        </span>
      </div>

      <div className="mt-4 rounded-lg border border-border bg-neutral-50 p-4">
        <div className="mb-4 flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-xs font-medium text-text">
            <DoorOpen size={13} aria-hidden="true" /> Door
          </span>
          <span className="flex flex-1 flex-col items-center gap-1">
            <span className="text-[11px] font-medium uppercase tracking-wide text-text-subtle">Board</span>
            <span className="h-1.5 w-full rounded-full bg-primary-200" aria-hidden="true" />
          </span>
        </div>
        {seatsQuery.isLoading ? (
          <SkeletonText lines={5} />
        ) : seats.length === 0 ? (
          <p className="text-sm text-text-muted">No seats found for this room.</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="grid min-w-[480px] gap-2" style={{ gridTemplateColumns: `1.25rem repeat(${columns}, minmax(0, 1fr))` }}>
              {/* Column numbers along the top, row numbers down the left. */}
              <span aria-hidden="true" />
              {Array.from({ length: columns }).map((_, c) => (
                <span key={`c${c}`} className="text-center tabular-nums text-xs font-medium text-text-muted" aria-hidden="true">
                  {c + 1}
                </span>
              ))}
              {Array.from({ length: rows }).flatMap((_, r) => [
                <span key={`l${r}`} className="flex items-center justify-center tabular-nums text-xs font-medium text-text-muted" aria-hidden="true">
                  {r + 1}
                </span>,
                ...Array.from({ length: columns }).map((__, c) => {
                  const s = byPos.get(`${r}:${c}`);
                  return s ? (
                    <SeatTile key={s.id} seat={s} selected={s.id === selected} onClick={() => setSelected(s.id === selected ? null : s.id)} />
                  ) : (
                    <span key={`${r}-${c}`} aria-hidden="true" />
                  );
                }),
              ])}
            </div>
          </div>
        )}
      </div>

      {seat && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface px-3 py-2" data-testid="seat-actions">
          <span className="text-sm font-semibold text-text">
            {seatName(seat.rowIndex, seat.colIndex)}
            {!seat.isActive && <span className="ml-1 font-normal text-text-muted">· out of use: {outOfUseLabel(seat.inactiveReason)}</span>}
          </span>
          <span className="flex flex-wrap items-center gap-1" role="group" aria-label={seat.isActive ? 'Take out of use because' : 'Reason it is out of use'}>
            <span className="text-xs text-text-muted">{seat.isActive ? 'Take out of use:' : 'Reason:'}</span>
            {SEAT_INACTIVE_REASONS.map((r) => (
              <Button
                key={r.value}
                size="sm"
                variant={!seat.isActive && (seat.inactiveReason ?? 'OTHER') === r.value ? 'primary' : 'secondary'}
                disabled={update.isPending}
                aria-pressed={!seat.isActive && (seat.inactiveReason ?? 'OTHER') === r.value}
                onClick={() => setOutOfUse(r.value)}
              >
                {r.label}
              </Button>
            ))}
          </span>
          {!seat.isActive && (
            <Button size="sm" variant="secondary" loading={update.isPending} onClick={() => toggle('is_active')}>
              Back in use
            </Button>
          )}
          <Button size="sm" variant="secondary" loading={update.isPending} onClick={() => toggle('is_accessible')} disabled={!seat.isActive}>
            {seat.isAccessible ? 'Unmark accessible' : 'Mark accessible'}
          </Button>
        </div>
      )}
      {update.isError && (
        <div className="mt-3">
          <Alert color="danger" title="Couldn't update the seat">
            {mapError(update.error).description}
          </Alert>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-5 text-sm text-text-muted">
        <span className="flex items-center gap-2">
          <span className="h-5 w-5 rounded border border-border bg-surface" /> Active seat
        </span>
        <span className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded border border-primary-800 bg-primary-50 text-primary-900">
            <Accessibility size={11} aria-hidden="true" />
          </span>
          Accessible seat
        </span>
        <span className="flex items-center gap-2">
          <span
            className="flex h-5 w-5 items-center justify-center rounded border border-neutral-300 text-text-subtle"
            style={{ backgroundImage: 'repeating-linear-gradient(135deg, #f3f4f6 0 4px, #e5e7eb 4px 8px)' }}
          >
            <Ban size={11} aria-hidden="true" />
          </span>
          Out of use (damaged, maintenance, reserved…)
        </span>
      </div>
    </Box>
  );
}

function BlackoutCard({ roomId, today }: { roomId: string; today: string }) {
  const blocks = useRoomAvailabilityBlocks(roomId, { all: true });
  const create = useCreateAvailabilityBlock(roomId);
  const [date, setDate] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState(REASONS[0]);
  const [other, setOther] = useState('');
  const [error, setError] = useState<string | null>(null);
  const upcoming = (blocks.data?.items ?? [])
    .filter((b: AvailabilityBlock) => b.date.slice(0, 10) >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));

  async function add() {
    setError(null);
    if (!date || !start || !end) return setError('Pick a date and a start and end time.');
    if (end <= start) return setError('The end time must be after the start time.');
    const text = reason === 'Other' ? other.trim() : reason;
    if (!text) return setError('Say why the room is blocked.');
    try {
      await create.mutateAsync({ date, start_time: start, end_time: end, reason: text });
      setDate('');
      setStart('');
      setEnd('');
      setOther('');
    } catch (err) {
      setError(mapError(err).description);
    }
  }

  const input =
    'h-10 w-full rounded-md border border-border bg-surface px-3 tabular-nums text-sm text-text focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
  return (
    <Box className="p-5" testId="blackouts">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-text">Blackout times</h2>
        <span className="text-xs text-text-muted">{upcoming.length} scheduled</span>
      </div>
      {blocks.isLoading ? (
        <Skeleton className="mt-3 h-16 w-full" />
      ) : blocks.isError ? (
        <ErrorState title="Couldn't load blackout times" onRetry={() => blocks.refetch()} />
      ) : upcoming.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">No blackout times coming up.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {upcoming.map((b) => (
            <li key={b.id} className="rounded-md border border-border bg-neutral-50 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2 tabular-nums text-sm text-text">
                <span>{longDate(b.date)}</span>
                <span>
                  {hhmm(b.startTime)} – {hhmm(b.endTime)}
                </span>
              </div>
              <div className="mt-1.5">
                <Chip
                  tone={/maint|repair|clean/i.test(b.reason) ? 'warning' : 'neutral'}
                  icon={/maint|repair/i.test(b.reason) ? <Wrench size={11} aria-hidden="true" /> : <CalendarDays size={11} aria-hidden="true" />}
                >
                  {b.reason}
                </Chip>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 border-t border-border pt-4">
        <Label>Add blackout</Label>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-text sm:col-span-2">
            Date
            <input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} className={cn(input, 'mt-1')} />
          </label>
          <div className="text-sm text-text sm:col-span-2">
            Time range
            <div className="mt-1 flex items-center gap-1">
              <input type="time" aria-label="Start time" value={start} onChange={(e) => setStart(e.target.value)} className={input} />
              <span aria-hidden="true">–</span>
              <input type="time" aria-label="End time" value={end} onChange={(e) => setEnd(e.target.value)} className={input} />
            </div>
          </div>
          <label className="text-sm text-text sm:col-span-2">
            Reason
            <select value={reason} onChange={(e) => setReason(e.target.value)} className={cn(input, 'mt-1 font-sans')}>
              {REASONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          {reason === 'Other' && (
            <input
              aria-label="Other reason"
              placeholder="What is it for?"
              value={other}
              onChange={(e) => setOther(e.target.value)}
              className={cn(input, 'font-sans sm:col-span-2')}
            />
          )}
        </div>
        {error && (
          <p className="mt-2 text-sm text-danger-text" role="alert">
            {error}
          </p>
        )}
        <button type="button" onClick={add} disabled={create.isPending} className={cn(outlineBtn, 'mt-3 w-full justify-center')}>
          <Plus size={15} aria-hidden="true" /> {create.isPending ? 'Adding…' : 'Add blackout'}
        </button>
      </div>
    </Box>
  );
}

function UpcomingExams({ roomId }: { roomId: string }) {
  const exams = useRoomExams(roomId);
  const list = exams.data?.upcoming ?? [];
  return (
    <Box className="p-5" testId="room-upcoming-exams">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-text">Upcoming exams in this room</h2>
        <span className="text-xs text-text-muted">{list.length} upcoming</span>
      </div>
      {exams.isLoading ? (
        <Skeleton className="mt-3 h-16 w-full" />
      ) : list.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">No exams booked here yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {list.map((e) => (
            <li key={e.id} className="flex items-start justify-between gap-3 py-3">
              <span className="min-w-0">
                <Link href={`/admin/exam-sessions/${e.id}`} className="block truncate text-sm font-semibold text-text hover:underline">
                  {e.name}
                </Link>
                <span className="tabular-nums text-xs text-text-muted">
                  {longDate(e.sessionDate)} · {hhmm(e.startTime)} – {hhmm(e.endTime)}
                </span>
              </span>
              <span className="shrink-0 rounded bg-info-bg px-2 py-0.5 tabular-nums text-xs font-semibold text-info-text">
                {e.seated} / {e.allocatedCapacity} seats
              </span>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function RoomDetail({ roomId }: { roomId: string }) {
  const now = useNow(5 * 60_000);
  const roomQuery = useRoom(roomId);
  const seatsQuery = useRoomSeats(roomId);
  const exams = useRoomExams(roomId);
  const updateRoom = useUpdateRoom(roomId);
  const [editOpen, setEditOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);

  if (roomQuery.isLoading)
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-12 w-64" />
        <Skeleton className="h-28 w-full" />
      </div>
    );
  if (roomQuery.isError || !roomQuery.data) {
    const m = mapError(roomQuery.error);
    return <ErrorState title={m.title} description={m.description} onRetry={() => roomQuery.refetch()} />;
  }
  const room = roomQuery.data;
  const seats = seatsQuery.data ?? [];
  const active = seats.filter((s) => s.isActive).length;
  const accessible = seats.filter((s) => s.isActive && s.isAccessible).length;
  const toMaintenance = room.status === 'ACTIVE';

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      <Link href="/admin/rooms" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-text-muted hover:text-text">
        <ArrowLeft size={15} aria-hidden="true" /> Rooms
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="tabular-nums text-[34px] font-semibold leading-none text-text md:text-[40px]">{room.roomNumber}</h1>
          <span className="text-base text-text-muted">
            {room.building} · {floorLabel(room.floor)}
          </span>
          <StatusChip status={room.status} />
        </div>
        <div className="flex gap-2">
          {room.status !== 'INACTIVE' && (
            <button type="button" className={outlineBtn} onClick={() => setStatusOpen(true)}>
              <Wrench size={15} aria-hidden="true" /> {toMaintenance ? 'Set maintenance' : 'Make active'}
            </button>
          )}
          <button type="button" className={solidBtn} onClick={() => setEditOpen(true)}>
            <Pencil size={14} aria-hidden="true" /> Edit
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat label="Capacity" value={room.capacity} sub={`${room.rows} rows × ${room.columns} columns`} />
        <Stat label="Active seats" value={seatsQuery.isLoading ? '—' : active} sub={`${seats.length - active} inactive`} />
        <Stat label="Accessible" value={seatsQuery.isLoading ? '—' : accessible} sub="Wheelchair accessible" />
        <Stat label="Exams this month" value={exams.data?.thisMonth ?? '—'} sub={`${exams.data?.upcoming.length ?? 0} upcoming scheduled`} />
      </div>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
        <SeatMapCard roomId={room.id} rows={room.rows} columns={room.columns} />
        <div className="flex flex-col gap-5">
          <BlackoutCard roomId={room.id} today={examToday(now)} />
          <UpcomingExams roomId={room.id} />
        </div>
      </div>

      <RoomFormModal open={editOpen} editing={room} onClose={() => setEditOpen(false)} />
      <ConfirmationDialog
        open={statusOpen}
        onOpenChange={(o) => {
          setStatusOpen(o);
          if (!o) updateRoom.reset();
        }}
        title={toMaintenance ? `Set ${room.roomNumber} to maintenance?` : `Make ${room.roomNumber} active?`}
        description={
          toMaintenance
            ? 'It is taken out of room allocation until you make it active again. Rooms booked for upcoming exams cannot be taken out until those exams move.'
            : 'It becomes available for room allocation again.'
        }
        confirmLabel={toMaintenance ? 'Set maintenance' : 'Make active'}
        loading={updateRoom.isPending}
        onConfirm={async () => {
          try {
            await updateRoom.mutateAsync({ status: toMaintenance ? 'MAINTENANCE' : 'ACTIVE' });
            setStatusOpen(false);
          } catch {
            // shown in the dialog
          }
        }}
        error={updateRoom.isError ? mapError(updateRoom.error).description : null}
      />
    </div>
  );
}

/** Screen 37 — one room: its numbers, the clickable seat map, blackout times (with an add form) and upcoming exams. */
export default function RoomDetailPage() {
  const params = useParams<{ id: string }>();
  // Keyed by id so a client-side move between two rooms never carries one room's selection or form into the other.
  return <RoomDetail key={params.id} roomId={params.id} />;
}
