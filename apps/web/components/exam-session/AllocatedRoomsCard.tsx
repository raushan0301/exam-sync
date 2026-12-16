'use client';

import { Button, cn } from '@/components/ui';
import { floorLabel } from '@/components/rooms/RoomPicker';
import type { ExamSessionDetail, ExamSessionOverview, Invigilator, SeatingPlanStatus } from '@/lib/queries/types';
import { SectionCard } from './SectionCard';

const SEATING_CHIP: Record<SeatingPlanStatus | 'NONE', { label: string; className: string }> = {
  FINALIZED: { label: 'Finalized', className: 'bg-success-bg text-success-text' },
  VALIDATED: { label: 'Seated', className: 'bg-success-bg text-success-text' },
  DRAFT: { label: 'Draft seating', className: 'bg-info-bg text-info-text' },
  FAILED: { label: 'Seating failed', className: 'bg-danger-bg text-danger-text' },
  SUPERSEDED: { label: 'Unseated', className: 'bg-warning-bg text-warning-text' },
  NONE: { label: 'Unseated', className: 'bg-warning-bg text-warning-text' },
};

function initials(name: string): string {
  const words = name
    .replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() || '?';
}

export interface AllocatedRoomsCardProps {
  session: ExamSessionDetail;
  overview?: ExamSessionOverview;
  invigilators?: Invigilator[];
  /** Shown as a link-style button in the header while more rooms can be requested. */
  onRequestMoreRooms?: () => void;
}

/**
 * The session's allocated rooms: code and place, how many of its seats this session fills (or plans to), the seating state, and
 * who invigilates it. The backup room, while one is held, shows as a dashed card.
 */
export function AllocatedRoomsCard({ session, overview, invigilators = [], onRequestMoreRooms }: AllocatedRoomsCardProps) {
  const students = session.rooms.reduce((sum, r) => sum + r.allocatedCapacity, 0);
  const capacity = session.rooms.reduce((sum, r) => sum + r.capacity, 0);
  return (
    <SectionCard
      title="Allocated rooms"
      aside={
        onRequestMoreRooms ? (
          <Button variant="tertiary" size="sm" onClick={onRequestMoreRooms}>
            Request more rooms
          </Button>
        ) : (
          <span className="tabular-nums text-xs text-text-muted">
            {session.rooms.length} room{session.rooms.length === 1 ? '' : 's'} · {students} of {capacity} seats
          </span>
        )
      }
    >
      <ul className="flex flex-col gap-3" aria-label="Allocated rooms">
        {session.rooms.map((room) => {
          const status = overview?.roomSeating.find((r) => r.roomId === room.id)?.status ?? null;
          const chip = SEATING_CHIP[status ?? 'NONE'];
          const duty = invigilators.filter((inv) => inv.roomId === room.id);
          const lead = duty.find((d) => d.role === 'LEAD_INVIGILATOR') ?? duty[0];
          // Before seating is generated nobody has a seat yet: `allocatedCapacity` is only how many students are planned here.
          const seated = status === 'DRAFT' || status === 'VALIDATED' || status === 'FINALIZED';
          const filled = seated ? room.allocatedCapacity : 0;
          const fill = room.capacity > 0 ? Math.min(100, Math.round((filled / room.capacity) * 100)) : 0;
          return (
            <li
              key={room.id}
              className="flex items-center gap-4 rounded-lg border border-border bg-neutral-50 px-4 py-3"
              data-testid="allocated-room"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums text-base font-semibold text-text">{room.roomNumber}</span>
                  <span className={cn('rounded-sm px-1.5 py-0.5 text-2xs font-medium', chip.className)}>{chip.label}</span>
                  <span className="text-xs text-text-muted">
                    {room.building} · {floorLabel(room.floor)}
                  </span>
                </div>
                <div
                  className="mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-neutral-200"
                  role="progressbar"
                  aria-label={`${room.roomNumber} seats filled`}
                  aria-valuemin={0}
                  aria-valuemax={room.capacity}
                  aria-valuenow={filled}
                >
                  <div className="h-full rounded-full bg-success-text" style={{ width: `${fill}%` }} />
                </div>
                <p className="mt-1 tabular-nums text-xs text-text-muted">
                  {filled} / {room.capacity} seats filled{seated ? '' : ` · ${room.allocatedCapacity} students planned`}
                </p>
              </div>
              {lead ? (
                <div className="flex shrink-0 items-center gap-2 text-xs text-text">
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-700 text-2xs font-semibold text-white"
                    aria-hidden="true"
                  >
                    {initials(lead.facultyName ?? '?')}
                  </span>
                  <span>
                    {lead.facultyName ?? 'Invigilator'}
                    {duty.length > 1 && <span className="text-text-muted"> +{duty.length - 1}</span>}
                  </span>
                </div>
              ) : (
                <span className="shrink-0 rounded-md border border-dashed border-border px-2 py-1 text-xs text-text-muted">No invigilator yet</span>
              )}
            </li>
          );
        })}
        {session.backupRoom && (
          <li className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-border px-4 py-3 text-sm">
            <span>
              <span className="tabular-nums font-semibold text-text">{session.backupRoom.roomNumber}</span>{' '}
              <span className="text-xs text-text-muted">
                {session.backupRoom.building} · {floorLabel(session.backupRoom.floor)}
              </span>
            </span>
            <span className="text-xs text-text-muted">Backup · {session.backupRoom.capacity} seats</span>
          </li>
        )}
      </ul>
      {onRequestMoreRooms && (
        <p className="mt-3 text-xs text-text-muted">
          Not enough seats, or want a roomier layout? Ask for more rooms — seating pauses until an admin decides, and finalized rooms are never
          touched.
        </p>
      )}
    </SectionCard>
  );
}
