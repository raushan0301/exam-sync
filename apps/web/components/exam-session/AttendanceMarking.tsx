'use client';

import { Check, Clock, MoreHorizontal, X } from 'lucide-react';
import { cn } from '@/components/ui';
import { SeatGrid } from '@/components/seating/SeatGrid';
import { seatName, seatNameFromLabel } from '@/lib/seat-name';
import type { AttendanceStatus, SeatingAssignment } from '@/lib/queries/types';
import { OutOfUseSeat } from '@/components/seating/OutOfUseSeat';

const STATUS_LABEL: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LATE: 'Late',
  EXCUSED: 'Excused',
  MEDICAL: 'Medical',
  OTHER: 'Other',
};

/** Tile colours per status. Only Present / Absent are marked from this screen; older records may hold the others. */
function tone(status: AttendanceStatus | undefined) {
  if (status === 'PRESENT') return { box: 'border-success-border bg-success-bg text-success-text', Icon: Check };
  if (status === 'ABSENT') return { box: 'border-danger-border bg-danger-bg text-danger-text', Icon: X };
  if (status) return { box: 'border-warning-border bg-warning-bg text-warning-text', Icon: Clock };
  return { box: 'border-border bg-surface text-text', Icon: MoreHorizontal };
}

/** `seat` is the seat's display name ("Row 3 · Column 12", see lib/seat-name.ts). */
export function attendanceLabel(seat: string, a: SeatingAssignment, status: AttendanceStatus | undefined): string {
  return `${seat}, ${a.student.name} (${a.student.rollNumber}), attendance ${status ? STATUS_LABEL[status] : 'not yet marked'}`;
}

/** Whether a student matches the roll / name search (empty search matches everyone). */
export function matchesSearch(a: SeatingAssignment, q: string): boolean {
  const needle = q.trim().toLowerCase();
  return !needle || a.student.rollNumber.toLowerCase().includes(needle) || a.student.name.toLowerCase().includes(needle);
}

interface Seat {
  id: string;
  rowIndex: number;
  colIndex: number;
  seatLabel: string;
  isActive: boolean;
  inactiveReason?: string | null;
  isAccessible: boolean;
}

export interface AttendanceSeatGridProps {
  seats: Seat[];
  assignmentBySeatId: Map<string, SeatingAssignment>;
  statusOf: (seatId: string) => AttendanceStatus | undefined;
  /** Seats used by an exam this invigilator does not mark here: grey, not clickable. */
  takenByOthers: Map<string, string>;
  search: string;
  onSeatClick: (assignment: SeatingAssignment) => void;
}

/**
 * The room as seen from the front (rows and seats numbered on the rulers): one tile per seat with a status icon (✓ present, ✕ absent, ··· not yet
 * marked), the roll number and the student's name. Tapping an occupied tile switches Present ↔ Absent. A search dims the other tiles.
 */
export function AttendanceSeatGrid({ seats, assignmentBySeatId, statusOf, takenByOthers, search, onSeatClick }: AttendanceSeatGridProps) {
  const tile = 'flex h-full w-full flex-col justify-between rounded-md border px-1.5 py-1 text-left font-mono text-[12px] leading-tight';
  return (
    <SeatGrid
      seats={seats}
      size="tile"
      frontLabel="Board · tap a student to switch Present / Absent"
      renderSeat={(seat) => {
        if (!seat.isActive) return <OutOfUseSeat seat={seat} />;
        const a = assignmentBySeatId.get(seat.id);
        const takenBy = a ? undefined : takenByOthers.get(seat.id);
        const name = seatName(seat.rowIndex, seat.colIndex);
        if (takenBy) {
          return (
            <div
              role="img"
              data-testid="seat-taken-by-other"
              aria-label={`${name}, used by another exam: ${takenBy}`}
              title={`${name} — used by ${takenBy}`}
              className={`${tile.replace('justify-between', 'justify-center')} border-dashed border-neutral-400 bg-neutral-200 text-text-subtle`}
            >
              <span className="line-clamp-2 font-sans text-[11px]">{takenBy}</span>
            </div>
          );
        }
        if (!a) {
          return (
            <div
              role="img"
              aria-label={`${name}, empty`}
              title={`${name}, empty`}
              className={`${tile.replace('justify-between', 'justify-center')} items-center border-dashed border-neutral-300 bg-surface text-text-subtle`}
            >
              <span className="font-sans text-[11px]">Empty</span>
            </div>
          );
        }
        const status = statusOf(seat.id);
        const { box, Icon } = tone(status);
        const dimmed = !matchesSearch(a, search);
        return (
          <button
            type="button"
            onClick={() => onSeatClick(a)}
            aria-label={attendanceLabel(name, a, status)}
            title={`${name} · ${a.student.name} · ${a.student.rollNumber} · ${a.quiz.title}`}
            className={cn(
              tile,
              box,
              'cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 active:scale-[0.97]',
              dimmed && 'opacity-30',
              seat.isAccessible && 'outline outline-2 outline-offset-1 outline-info-border',
            )}
          >
            <span className="flex items-center justify-between gap-1 font-semibold">
              <span className="truncate">{a.student.rollNumber}</span>
              <Icon size={13} className="shrink-0" aria-hidden="true" />
            </span>
            <span className="truncate font-sans text-[11px] opacity-80" data-testid="seat-student-name">
              {a.student.name}
            </span>
          </button>
        );
      }}
    />
  );
}

export interface AttendanceListProps {
  rows: { seatLabel: string; assignment: SeatingAssignment }[];
  statusOf: (seatId: string) => AttendanceStatus | undefined;
  onSet: (assignment: SeatingAssignment, status: 'PRESENT' | 'ABSENT') => void;
}

function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() || '?';
}

/** List mode: seat, roll, name and two large P / A buttons per student (44px tap targets). */
export function AttendanceList({ rows, statusOf, onSet }: AttendanceListProps) {
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-text-muted">No student matches this search.</p>;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface" aria-label="Students">
      {rows.map(({ seatLabel, assignment: a }) => {
        const status = statusOf(a.seatId);
        return (
          <li key={a.seatId} className="flex items-center gap-3 px-3 py-2" data-testid="attendance-row">
            <span className="w-16 shrink-0 whitespace-pre-line text-xs font-semibold leading-tight text-text">{seatNameFromLabel(seatLabel).replace(' · ', '\n')}</span>
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-[12px] font-semibold text-text-muted"
              aria-hidden="true"
            >
              {initials(a.student.name)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-text">{a.student.name}</span>
              <span className="block font-mono text-xs text-text-muted">
                {a.student.rollNumber}
                {status && status !== 'PRESENT' && status !== 'ABSENT' && ` · ${STATUS_LABEL[status]}`}
              </span>
            </span>
            <span className="flex shrink-0 gap-1.5" role="group" aria-label={`Attendance for ${a.student.name}`}>
              {(['PRESENT', 'ABSENT'] as const).map((s) => {
                const on = status === s;
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${STATUS_LABEL[s]}: ${a.student.name}`}
                    onClick={() => !on && onSet(a, s)}
                    className={cn(
                      'h-11 w-11 rounded-md border font-mono text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                      on
                        ? s === 'PRESENT'
                          ? 'border-success-text bg-success-text text-white'
                          : 'border-danger-text bg-danger-text text-white'
                        : 'border-border bg-surface text-text-muted hover:bg-neutral-50',
                    )}
                  >
                    {s === 'PRESENT' ? 'P' : 'A'}
                  </button>
                );
              })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
