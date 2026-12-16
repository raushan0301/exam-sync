'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Accessibility, CalendarDays, FileUp, LayoutGrid, MoreHorizontal, Plus, Rows3 } from 'lucide-react';
import { ConfirmationDialog, ErrorState, Skeleton } from '@/components/ui';
import { RoomFormModal } from '@/components/admin/RoomFormModal';
import { cn } from '@/components/ui/utils';
import { BulkImportModal } from '@/components/bulk-import/BulkImportModal';
import { AdminPageHeader, Box, FilterSelect, StatusChip, outlineBtn, solidBtn, td, th } from '@/components/admin/AdminBits';
import { useRooms } from '@/lib/queries/useRooms';
import { useRoomsAvailability } from '@/lib/queries/useRoomsAvailability';
import { useUpdateRoom, useBulkImportRooms, downloadRoomTemplate } from '@/lib/mutations/useRoomMutations';
import { fetchImportJob } from '@/lib/mutations/useStudentMutations';
import { mapError } from '@/lib/error-mapping';
import { examToday } from '@/lib/student-exams';
import { floorLabel } from '@/lib/room-labels';
import { useNow } from '@/lib/useNow';
import type { Room, RoomBookedRange, RoomStatus } from '@/lib/queries/types';

/** Today's use of a room: the exams booked in it, or why it is closed. */
function usage(room: Room, ranges: RoomBookedRange[]): { tone: 'busy' | 'off' | 'free'; text: string } {
  if (room.status === 'INACTIVE') return { tone: 'off', text: 'Archived' };
  const block = ranges.find((r) => r.source === 'AVAILABILITY_BLOCK');
  if (room.status === 'MAINTENANCE') return { tone: 'off', text: `Unavailable${block?.reason ? ` · ${block.reason}` : ''}` };
  const exams = [...new Set(ranges.filter((r) => r.source === 'EXAM_SESSION').map((r) => r.exam_session_name ?? 'an exam'))];
  if (exams.length) return { tone: 'busy', text: `In use today · ${exams.join(', ')}` };
  if (block) return { tone: 'off', text: `Blocked today · ${block.reason ?? 'unavailable'}` };
  return { tone: 'free', text: 'Free today' };
}

function Usage({ u }: { u: ReturnType<typeof usage> }) {
  if (u.tone === 'busy')
    return (
      <span title={u.text} className="inline-flex max-w-[min(100%,280px)] items-center gap-1 overflow-hidden rounded bg-info-bg px-2 py-0.5 text-xs font-semibold text-info-text">
        <CalendarDays size={12} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{u.text}</span>
      </span>
    );
  return <span className="text-sm text-text-muted">{u.text}</span>;
}

function RowMenu({ room, onEdit, onStatus }: { room: Room; onEdit: () => void; onStatus: (s: RoomStatus) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const item = 'flex min-h-[40px] w-full items-center px-3 text-left text-sm hover:bg-neutral-100';
  return (
    <div className="relative" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label={`Actions for ${room.roomNumber}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-neutral-100 hover:text-text"
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-dropdown mt-1 w-48 rounded-md border border-border bg-surface py-1 shadow-elevated">
          <Link role="menuitem" href={`/admin/rooms/${room.id}`} className={item}>
            View seats & blackouts
          </Link>
          <button type="button" role="menuitem" className={item} onClick={() => (setOpen(false), onEdit())}>
            Edit details
          </button>
          {room.status !== 'MAINTENANCE' && room.status !== 'INACTIVE' && (
            <button type="button" role="menuitem" className={item} onClick={() => (setOpen(false), onStatus('MAINTENANCE'))}>
              Set maintenance
            </button>
          )}
          {room.status !== 'ACTIVE' && (
            <button type="button" role="menuitem" className={item} onClick={() => (setOpen(false), onStatus('ACTIVE'))}>
              Make active
            </button>
          )}
          {room.status !== 'INACTIVE' && (
            <button type="button" role="menuitem" className={cn(item, 'text-danger-text')} onClick={() => (setOpen(false), onStatus('INACTIVE'))}>
              Deactivate
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Screen 36 — every exam room with its layout, accessible seats, status and today's use. Rooms are few, so the whole
 * list loads once and every filter (building, floor, status, size, accessible seats) works on all of it.
 */
export default function RoomsPage() {
  const router = useRouter();
  const now = useNow(5 * 60_000);
  const [building, setBuilding] = useState('');
  const [floor, setFloor] = useState('');
  const [status, setStatus] = useState('');
  const [minCapacity, setMinCapacity] = useState('');
  const [accessibleOnly, setAccessibleOnly] = useState(false);
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Room | null>(null);
  const [statusChange, setStatusChange] = useState<{ room: Room; to: RoomStatus } | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const rooms = useRooms({ all: true });
  const today = useRoomsAvailability({ date: examToday(now) });
  const statusMutation = useUpdateRoom(statusChange?.room.id ?? '');
  const bulkImport = useBulkImportRooms();

  const all = rooms.data?.items ?? [];
  const rangesByRoom = new Map((today.data ?? []).map((e) => [e.room.id, e.bookedRanges]));
  const buildings = [...new Set(all.map((r) => r.building))].sort();
  const floors = [...new Set(all.map((r) => r.floor))].sort((a, b) => a - b);
  const items = all
    .filter((r) => !building || r.building === building)
    .filter((r) => floor === '' || r.floor === Number(floor))
    .filter((r) => !status || r.status === status)
    .filter((r) => !minCapacity || r.capacity >= Number(minCapacity))
    .filter((r) => !accessibleOnly || (r.accessibleSeats ?? 0) > 0)
    .sort((a, b) => a.building.localeCompare(b.building) || a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }));
  const live = all.filter((r) => r.status !== 'INACTIVE');
  const seats = live.reduce((n, r) => n + (r.activeSeats ?? r.capacity), 0);

  async function confirmStatus() {
    if (!statusChange) return;
    try {
      await statusMutation.mutateAsync({ status: statusChange.to });
      setStatusChange(null);
    } catch {
      // shown in the dialog (e.g. the room has upcoming exams)
    }
  }

  const openEdit = (r: Room) => {
    setEditing(r);
    setFormOpen(true);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      <AdminPageHeader
        title="Rooms"
        subtitle={rooms.isLoading ? ' ' : `${seats.toLocaleString('en-IN')} seats in ${live.length} rooms`}
        actions={
          <>
            <button type="button" className={outlineBtn} onClick={() => setImportOpen(true)}>
              <FileUp size={15} aria-hidden="true" /> Import CSV
            </button>
            <button
              type="button"
              className={solidBtn}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus size={15} aria-hidden="true" /> Add room
            </button>
          </>
        }
      />

      <Box className="flex flex-wrap items-center gap-2 p-3">
        <FilterSelect
          label="Building"
          value={building}
          onChange={setBuilding}
          className="min-w-[180px]"
          options={[{ value: '', label: 'All buildings' }, ...buildings.map((b) => ({ value: b, label: b }))]}
        />
        <FilterSelect
          label="Floor"
          value={floor}
          onChange={setFloor}
          options={[{ value: '', label: 'All floors' }, ...floors.map((f) => ({ value: String(f), label: floorLabel(f) }))]}
        />
        <FilterSelect
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: '', label: 'All statuses' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'MAINTENANCE', label: 'Maintenance' },
            { value: 'INACTIVE', label: 'Inactive' },
          ]}
        />
        <FilterSelect
          label="Minimum capacity"
          value={minCapacity}
          onChange={setMinCapacity}
          options={[
            { value: '', label: 'Min capacity: Any' },
            ...[30, 50, 100, 150].map((n) => ({ value: String(n), label: `Min capacity: ${n}` })),
          ]}
        />
        <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-neutral-50 px-3 text-sm text-text">
          <input type="checkbox" checked={accessibleOnly} onChange={(e) => setAccessibleOnly(e.target.checked)} className="h-4 w-4 accent-primary-900" />
          Has accessible seats
        </label>
        <div className="ml-auto flex rounded-md border border-border bg-neutral-50 p-0.5" role="group" aria-label="View">
          {(
            [
              ['table', 'Table', Rows3],
              ['cards', 'Cards', LayoutGrid],
            ] as const
          ).map(([v, label, Icon]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm',
                view === v ? 'bg-surface font-semibold text-text shadow-sm' : 'text-text-muted hover:text-text',
              )}
            >
              <Icon size={14} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      </Box>

      {rooms.isLoading ? (
        <Box className="flex flex-col gap-3 p-5">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </Box>
      ) : rooms.isError ? (
        <ErrorState title="Couldn't load rooms" description={mapError(rooms.error).description} onRetry={() => rooms.refetch()} retrying={rooms.isFetching} />
      ) : items.length === 0 ? (
        <Box className="px-5 py-14 text-center text-sm text-text-muted" testId="rooms-empty">
          {all.length === 0 ? 'No rooms yet — add the first room to get started.' : 'No rooms match these filters.'}
        </Box>
      ) : view === 'table' ? (
        <Box className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[1000px]">
              <thead className="border-b border-border bg-neutral-50">
                <tr>
                  <th className={th}>Room</th>
                  <th className={th}>Building</th>
                  <th className={th}>Floor</th>
                  <th className={th}>Capacity</th>
                  <th className={th}>Layout</th>
                  <th className={th}>Accessible</th>
                  <th className={th}>Status</th>
                  <th className={th}>Today&apos;s usage</th>
                  <th className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((r) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-neutral-50" onClick={() => router.push(`/admin/rooms/${r.id}`)} data-testid="room-row">
                    <td className={cn(td, 'py-4')}>
                      <Link href={`/admin/rooms/${r.id}`} className="tabular-nums text-base font-semibold text-text hover:underline" onClick={(e) => e.stopPropagation()}>
                        {r.roomNumber}
                      </Link>
                    </td>
                    <td className={td}>{r.building}</td>
                    <td className={cn(td, 'whitespace-nowrap')}>{floorLabel(r.floor)}</td>
                    <td className={cn(td, 'whitespace-nowrap')}>{r.capacity} seats</td>
                    <td className={cn(td, 'tabular-nums')}>
                      {r.rows} × {r.columns}
                    </td>
                    <td className={td}>
                      {(r.accessibleSeats ?? 0) > 0 ? (
                        <span className="inline-flex items-center gap-1 tabular-nums" aria-label={`${r.accessibleSeats} accessible seats`}>
                          <Accessibility size={14} aria-hidden="true" /> {r.accessibleSeats}
                        </span>
                      ) : (
                        <span className="tabular-nums text-text-muted">0</span>
                      )}
                    </td>
                    <td className={td}>
                      <StatusChip status={r.status} />
                    </td>
                    <td className={td}>{today.isLoading ? <Skeleton className="h-4 w-24" /> : <Usage u={usage(r, rangesByRoom.get(r.id) ?? [])} />}</td>
                    <td className={cn(td, 'w-12')}>
                      <RowMenu room={r} onEdit={() => openEdit(r)} onStatus={(to) => setStatusChange({ room: r, to })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Box>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {items.map((r) => (
            <li key={r.id}>
              <Box className="flex h-full flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/admin/rooms/${r.id}`} className="tabular-nums text-lg font-semibold text-text hover:underline">
                    {r.roomNumber}
                  </Link>
                  <RowMenu room={r} onEdit={() => openEdit(r)} onStatus={(to) => setStatusChange({ room: r, to })} />
                </div>
                <p className="-mt-2 text-sm text-text-muted">
                  {r.building} · {floorLabel(r.floor)}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <StatusChip status={r.status} />
                  <span className="tabular-nums text-text">{r.capacity} seats</span>
                  <span className="tabular-nums text-text-muted">
                    {r.rows} × {r.columns}
                  </span>
                  {(r.accessibleSeats ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1 tabular-nums text-text">
                      <Accessibility size={13} aria-hidden="true" /> {r.accessibleSeats}
                    </span>
                  )}
                </div>
                <div className="mt-auto min-w-0">
                  <Usage u={usage(r, rangesByRoom.get(r.id) ?? [])} />
                </div>
              </Box>
            </li>
          ))}
        </ul>
      )}

      <RoomFormModal open={formOpen} editing={editing} onClose={() => setFormOpen(false)} />

      <ConfirmationDialog
        open={!!statusChange}
        onOpenChange={(o) => {
          if (!o) {
            setStatusChange(null);
            statusMutation.reset();
          }
        }}
        title={
          statusChange?.to === 'INACTIVE' ? `Deactivate ${statusChange.room.roomNumber}?` : statusChange?.to === 'MAINTENANCE' ? `Set ${statusChange?.room.roomNumber} to maintenance?` : `Make ${statusChange?.room.roomNumber} active?`
        }
        description={
          statusChange?.to === 'ACTIVE'
            ? 'It becomes available for room allocation again.'
            : 'It is taken out of room allocation. Rooms already booked for upcoming exams cannot be taken out until those exams move.'
        }
        confirmLabel={statusChange?.to === 'INACTIVE' ? 'Deactivate' : statusChange?.to === 'MAINTENANCE' ? 'Set maintenance' : 'Make active'}
        destructive={statusChange?.to === 'INACTIVE'}
        loading={statusMutation.isPending}
        onConfirm={confirmStatus}
        error={statusMutation.isError ? mapError(statusMutation.error).description : null}
      />

      <BulkImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        entityLabel="Room"
        onDownloadTemplate={downloadRoomTemplate}
        onUpload={(file) => bulkImport.mutateAsync(file)}
        onPollJob={fetchImportJob}
      />
    </div>
  );
}
