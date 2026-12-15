'use client';

import { useMemo, useState } from 'react';
import type { Attendance, AttendanceStatus, SeatingAssignment } from '@/lib/queries/types';
import { seatName } from '@/lib/seat-name';
import { SeatGrid, seatBoxClass } from './SeatGrid';
import { OutOfUseSeat } from './OutOfUseSeat';

export interface SeatMapProps {
  /** Every seat in the room (active + inactive) — from `useRoomSeats`, same shape `app/admin/rooms/[id]` already renders. */
  seats: { id: string; rowIndex: number; colIndex: number; seatLabel: string; isActive: boolean; isAccessible: boolean; inactiveReason?: string | null }[];
  /** Occupied seats for this plan, each carrying its student + quiz join. */
  assignments: SeatingAssignment[];
  /**
   * How to color occupied seats. `'subject'` (default) colors by quiz —
   * the M8 read-only mode. `'attendance'` (M9) colors by
   * `AttendanceStatus` instead and makes occupied seats CLICKABLE via
   * `onAttendanceSeatClick`. `'incident'` also colors by subject (same
   * palette as `'subject'`) but makes occupied seats clickable via
   * `onIncidentSeatClick`, and highlights `selectedSeatId` distinctly —
   * used by the incident-report form's "pick the seat/student" picker.
   */
  coloring?: 'subject' | 'attendance' | 'incident';
  /** `coloring="incident"` only: the currently-picked seat, highlighted distinctly from other occupied seats. */
  selectedSeatId?: string;
  /** `coloring="incident"` only: multiple picked seats (bulk selection), highlighted distinctly. */
  selectedSeatIds?: string[];
  /** `coloring="incident"` only: called when an occupied seat is clicked. Empty seats are not clickable. */
  onIncidentSeatClick?: (assignment: SeatingAssignment) => void;
  /**
   * `coloring="attendance"` only: this quiz/session's attendance rows,
   * keyed by `seatId` (a seat holds at most one active occupant per plan,
   * so this is unambiguous). A seat with an assignment but no entry here
   * is occupied-but-unmarked.
   */
  attendanceBySeatId?: Map<string, Attendance>;
  /**
   * `coloring="attendance"` only: called when an occupied seat is clicked,
   * instead of opening the read-only student/quiz popover. The caller
   * (which owns the mark/update mutations) is responsible for rendering
   * whatever quick-mark UI it wants — this component only reports the
   * click, it never calls a mutation itself.
   */
  onAttendanceSeatClick?: (assignment: SeatingAssignment, attendance: Attendance | undefined) => void;
  /**
   * `coloring="attendance"` only: a display-only status override per
   * seatId, applied ON TOP of `attendanceBySeatId` for color/tooltip
   * purposes — lets the caller show the new status the instant a seat is
   * clicked, instead of waiting on the mark/update round trip and the
   * subsequent query refetch (two network round trips of visible lag
   * otherwise). Deliberately NOT used for the click callback's own
   * `attendance` argument — that still reflects the real record (its
   * `id`/`locked` are what the next mutation call actually needs), so an
   * optimistic entry only ever affects what's painted, never the mutation
   * logic built on top of it.
   */
  attendanceOverrideBySeatId?: Map<string, AttendanceStatus>;
  /**
   * Seats in this room used by ANOTHER exam session sharing the room at an
   * overlapping time (`SeatingPlan.takenByOthers`). Drawn greyed out with
   * that quiz's title; never clickable.
   */
  takenByOthers?: { seatId: string; quizTitle: string }[];
}

const TAKEN_BY_OTHERS_COLOR = '#d1d5db';

const ATTENDANCE_COLORS: Record<AttendanceStatus, string> = {
  PRESENT: '#16a34a', // success
  ABSENT: '#dc2626', // danger
  LATE: '#d97706', // warning
  EXCUSED: '#6b7280', // neutral-ish, distinct from unmarked
  MEDICAL: '#0891b2',
  OTHER: '#9333ea',
};
const UNMARKED_COLOR = '#9ca3af'; // clear "occupied but not yet marked" neutral, distinct from empty (bg-surface)

const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LATE: 'Late',
  EXCUSED: 'Excused',
  MEDICAL: 'Medical',
  OTHER: 'Other',
};

/**
 * Read-only-by-default physical seat grid: reuses the CSS-grid-of-buttons
 * technique from `app/admin/rooms/[id]/page.tsx`'s simple seat toggle.
 * `coloring="subject"` (M8) colors occupied seats by subject and shows a
 * student+quiz popover on click, with NO edit/reassign affordance — see
 * that mode's own note below. `coloring="attendance"` (M9) colors by
 * attendance status and reports seat clicks upward via
 * `onAttendanceSeatClick` so the caller can drive `useMarkAttendance`/
 * `useUpdateAttendance` — there is still no seat REASSIGNMENT here in
 * either mode, since `POST /seating-plans/{id}/swap` does not exist on the
 * backend (the controller's own header comment discloses this as a
 * deliberate deferral); attendance status is a distinct field from seat
 * assignment and marking it never moves a student's seat.
 */
const SELECTED_INCIDENT_COLOR = '#dc2626';

export function SeatMap({
  seats,
  assignments,
  coloring = 'subject',
  attendanceBySeatId,
  onAttendanceSeatClick,
  attendanceOverrideBySeatId,
  selectedSeatId,
  selectedSeatIds,
  onIncidentSeatClick,
  takenByOthers,
}: SeatMapProps) {
  const takenBySeatId = useMemo(() => new Map((takenByOthers ?? []).map((t) => [t.seatId, t.quizTitle])), [takenByOthers]);
  const takenTitles = useMemo(() => [...new Set((takenByOthers ?? []).map((t) => t.quizTitle))], [takenByOthers]);
  const [openSeatId, setOpenSeatId] = useState<string | null>(null);
  const selectedSeatSet = useMemo(() => {
    const set = new Set(selectedSeatIds ?? []);
    if (selectedSeatId) set.add(selectedSeatId);
    return set;
  }, [selectedSeatId, selectedSeatIds]);

  const assignmentBySeatId = useMemo(() => {
    const map = new Map<string, SeatingAssignment>();
    for (const a of assignments) map.set(a.seatId, a);
    return map;
  }, [assignments]);

  const subjectColors = useMemo(() => {
    const subjectIds = Array.from(new Set(assignments.map((a) => a.quiz.id)));
    const map = new Map<string, string>();
    for (const id of subjectIds) map.set(id, hashToPaletteColor(id));
    return map;
  }, [assignments]);


  const legendEntries = useMemo(() => {
    const seen = new Map<string, string>();
    for (const a of assignments) {
      if (!seen.has(a.quiz.id)) seen.set(a.quiz.id, a.quiz.title);
    }
    return [...seen.entries()];
  }, [assignments]);

  const openSeat = openSeatId ? seats.find((s) => s.id === openSeatId) : undefined;
  const openAssignment = openSeatId ? assignmentBySeatId.get(openSeatId) : undefined;

  if (seats.length === 0) {
    return <p className="text-sm text-text-muted">This room has no seats configured.</p>;
  }

  const isAttendanceMode = coloring === 'attendance';
  const isIncidentMode = coloring === 'incident';
  // Attendance and incident picking are touch flows (live exam room): wide ≥44px cells showing the student's name
  // (roll number on hover) instead of the seat label. Review screens stay compact with seat labels.
  const showNames = isAttendanceMode || isIncidentMode;
  const gridSize = showNames ? 'name' : 'sm';
  const activeSeats = seats.filter((s) => s.isActive);
  const activeSeatCount = activeSeats.length;
  const occupiedCount = activeSeats.filter((s) => assignmentBySeatId.has(s.id)).length;
  const takenCount = activeSeats.filter((s) => !assignmentBySeatId.has(s.id) && takenBySeatId.has(s.id)).length;

  function effectiveStatus(seatId: string): AttendanceStatus | undefined {
    return attendanceOverrideBySeatId?.get(seatId) ?? attendanceBySeatId?.get(seatId)?.status;
  }

  function seatColor(assignment: SeatingAssignment | undefined, seatId: string): string | undefined {
    if (!assignment) return undefined;
    if (isIncidentMode && selectedSeatSet.has(seatId)) return SELECTED_INCIDENT_COLOR;
    if (isAttendanceMode) {
      const status = effectiveStatus(seatId);
      return status ? ATTENDANCE_COLORS[status] : UNMARKED_COLOR;
    }
    return subjectColors.get(assignment.quiz.id);
  }

  function seatLabel(assignment: SeatingAssignment | undefined, seatId: string, seatLabelText: string): string {
    if (!assignment) return `${seatLabelText}, empty`;
    if (isIncidentMode) {
      const selectedText = selectedSeatSet.has(seatId) ? ', selected' : '';
      return `${seatLabelText}, ${assignment.student.name} (${assignment.student.rollNumber})${selectedText}`;
    }
    if (isAttendanceMode) {
      const status = effectiveStatus(seatId);
      const statusText = status ? ATTENDANCE_STATUS_LABELS[status] : 'not yet marked';
      return `${seatLabelText}, ${assignment.student.name} (${assignment.student.rollNumber}), attendance ${statusText}`;
    }
    return `${seatLabelText}, occupied by ${assignment.student.name} (${assignment.student.rollNumber}), ${assignment.quiz.title}`;
  }

  function onSeatClick(seatId: string, assignment: SeatingAssignment | undefined) {
    if (!assignment) return;
    if (isIncidentMode) {
      onIncidentSeatClick?.(assignment);
      return;
    }
    if (isAttendanceMode) {
      onAttendanceSeatClick?.(assignment, attendanceBySeatId?.get(seatId));
      return;
    }
    setOpenSeatId(seatId);
  }

  return (
    <div className="flex flex-col gap-3">
      <SeatGrid
        seats={seats}
        size={gridSize}
        renderSeat={(seat) => {
          // Out-of-use seats are drawn hatched with their reason, so they never read as a gap or a free seat.
          if (!seat.isActive) return <OutOfUseSeat seat={seat} compact={gridSize === 'sm'} />;
          const assignment = assignmentBySeatId.get(seat.id);
          const takenBy = assignment ? undefined : takenBySeatId.get(seat.id);
          const name = seatName(seat.rowIndex, seat.colIndex);
          if (takenBy) {
            return (
              <div
                role="img"
                data-testid="seat-taken-by-other"
                title={`${name} — used by ${takenBy}`}
                aria-label={`${name}, used by another exam: ${takenBy}`}
                className={`${seatBoxClass(gridSize)} border-dashed text-text-subtle`}
                style={{ backgroundColor: TAKEN_BY_OTHERS_COLOR, borderColor: '#9ca3af' }}
              />
            );
          }
          const color = seatColor(assignment, seat.id);
          return (
            <button
              type="button"
              onClick={() => onSeatClick(seat.id, assignment)}
              title={
                assignment
                  ? showNames
                    ? `Roll No. ${assignment.student.rollNumber} — ${assignment.student.name} · ${assignment.quiz.title} · ${name}`
                    : seatLabel(assignment, seat.id, name)
                  : `${name}, empty`
              }
              aria-label={seatLabel(assignment, seat.id, name)}
              className={[
                seatBoxClass(gridSize),
                assignment
                  ? 'cursor-pointer text-white shadow-sm hover:-translate-y-px hover:shadow-md hover:brightness-110'
                  : 'cursor-default border-border bg-surface text-text-subtle',
                seat.isAccessible ? 'ring-2 ring-info-text ring-offset-1' : '',
                openSeatId === seat.id ? 'ring-2 ring-neutral-900 ring-offset-1' : '',
              ].join(' ')}
              style={color ? { backgroundColor: color, borderColor: color } : undefined}
            >
              {showNames && assignment ? (
                <span className="flex min-w-0 flex-col items-center gap-0.5">
                  <span className="line-clamp-2 break-words">{assignment.student.name}</span>
                  <span className="font-mono text-[11px] font-normal opacity-90" data-testid="seat-roll-number">
                    {assignment.student.rollNumber}
                  </span>
                </span>
              ) : null}
            </button>
          );
        }}
      />

      <p className="text-xs text-text-muted" data-testid="seat-summary">
        {activeSeatCount} seats · {occupiedCount} occupied · {activeSeatCount - occupiedCount - takenCount} empty
        {takenCount > 0 ? ` · ${takenCount} used by another exam` : ''}
      </p>

      {isAttendanceMode ? (
        <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
          <span className="font-medium text-text">Legend:</span>
          {(['PRESENT', 'ABSENT'] as AttendanceStatus[]).map((status) => (
            <span key={status} className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: ATTENDANCE_COLORS[status] }} aria-hidden="true" />
              {ATTENDANCE_STATUS_LABELS[status]}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: UNMARKED_COLOR }} aria-hidden="true" />
            Not yet marked
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-sm border border-border bg-surface" aria-hidden="true" />
            Empty
          </span>
          <span className="text-text-subtle">Everyone starts Present — tap a student to mark Absent, tap again to undo. Hover a name for the roll no.</span>
        </div>
      ) : isIncidentMode ? (
        <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
          <span className="font-medium text-text">Legend:</span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: SELECTED_INCIDENT_COLOR }} aria-hidden="true" />
            Selected
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-sm border border-border bg-surface" aria-hidden="true" />
            Empty
          </span>
          <span className="text-text-subtle">Click an occupied seat to attach that student to this report.</span>
        </div>
      ) : (
        legendEntries.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
            <span className="font-medium text-text">Legend:</span>
            {legendEntries.map(([quizId, title]) => (
              <span key={quizId} className="flex items-center gap-1.5">
                <span
                  className="inline-block h-3 w-3 rounded-sm"
                  style={{ backgroundColor: subjectColors.get(quizId) }}
                  aria-hidden="true"
                />
                {title}
              </span>
            ))}
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-sm border border-border bg-surface" aria-hidden="true" />
              Empty
            </span>
          </div>
        )
      )}

      {takenTitles.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted" data-testid="taken-by-others-legend">
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-3 w-3 rounded-sm border border-dashed"
              style={{ backgroundColor: TAKEN_BY_OTHERS_COLOR, borderColor: '#9ca3af' }}
              aria-hidden="true"
            />
            Used by another exam sharing this room: {takenTitles.join(', ')}
          </span>
        </div>
      )}

      {!isAttendanceMode && openSeat && openAssignment && (
        <div
          role="dialog"
          aria-label={`${seatName(openSeat.rowIndex, openSeat.colIndex)} details`}
          className="w-fit rounded border border-border bg-surface p-3 text-sm shadow-sm"
        >
          <div className="mb-1 flex items-center justify-between gap-4">
            <span className="font-medium text-text">{seatName(openSeat.rowIndex, openSeat.colIndex)}</span>
            <button
              type="button"
              onClick={() => setOpenSeatId(null)}
              className="text-xs text-text-muted hover:text-text"
              aria-label="Close"
            >
              Close
            </button>
          </div>
          <dl className="flex flex-col gap-0.5 text-text-muted">
            <div>
              <dt className="inline text-text-muted">Student: </dt>
              <dd className="inline text-text">{openAssignment.student.name}</dd>
            </div>
            <div>
              <dt className="inline text-text-muted">Roll No.: </dt>
              <dd className="inline font-mono text-xs text-text">{openAssignment.student.rollNumber}</dd>
            </div>
          </dl>
          {/* Deliberately no edit/reassign/swap action here — read-only, see component doc comment. */}
        </div>
      )}
    </div>
  );
}

// Fixed, high-contrast palette (validated for light/dark legibility) —
// deterministic hash-to-index keeps the same quiz always mapped to the
// same color across renders/reloads, not a random hue-per-render.
const PALETTE = [
  '#2563eb', // blue
  '#dc2626', // red
  '#16a34a', // green
  '#d97706', // amber
  '#9333ea', // purple
  '#0891b2', // cyan
  '#db2777', // pink
  '#65a30d', // lime
];

function hashToPaletteColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % PALETTE.length;
  return PALETTE[idx];
}
