'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui';
import { formatTime } from '@/lib/format-time';
import type { AttendanceStatus, Incident, SeatingAssignment } from '@/lib/queries/types';
import { seatName, seatNameFromLabel } from '@/lib/seat-name';
import { outOfUseLabel, outOfUseSummary } from '@/lib/seat-out-of-use';

export interface PrintSeatingPlanProps {
  session: { name: string; sessionDate: string; startTime: string; endTime: string };
  room: { building: string; roomNumber: string; floor?: number };
  /** Every seat in the room (from `useRoomSeats`). */
  seats: { id: string; rowIndex: number; colIndex: number; seatLabel: string; isActive: boolean; inactiveReason?: string | null }[];
  assignments: SeatingAssignment[];
  /** Seats used by another exam sharing the room (`SeatingPlan.takenByOthers`). */
  takenByOthers?: { seatId: string; quizTitle: string }[];
  /** e.g. "Draft" / "Finalized" — printed in the header so a draft copy is never mistaken for the final one. */
  statusLabel?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  /**
   * Turns the sheet into an attendance record: each seat and list row shows Present / Absent, and the room's
   * incidents are listed (and marked against their students). Omit for a plain seating plan.
   */
  attendance?: PrintAttendance;
}

export interface PrintAttendance {
  statusOf: (seatId: string) => AttendanceStatus | undefined;
  incidents: Pick<Incident, 'id' | 'incidentType' | 'severity' | 'status' | 'studentId' | 'seatId' | 'description' | 'createdAt' | 'studentLabel' | 'seatLabel'>[];
}

const STATUS_TEXT: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LATE: 'Late',
  EXCUSED: 'Excused',
  MEDICAL: 'Medical',
  OTHER: 'Other',
};
const humanize = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');

/**
 * "Print" button for one room's seating plan. Renders a print-only sheet
 * (header, seat grid with roll numbers, and a roll-number-ordered list with
 * a signature column) into <body>, then opens the browser's print dialog —
 * which also offers "Save as PDF". Everything else on the page is hidden
 * while printing (see `.seating-print-root` in styles/globals.css).
 */
export function PrintSeatingPlan({ session, room, seats, assignments, takenByOthers, statusLabel, size = 'sm', disabled, attendance }: PrintSeatingPlanProps) {
  return (
    <PrintSeatingPlans
      session={session}
      sheets={[{ room, seats, assignments, takenByOthers, statusLabel, attendance }]}
      label="Print"
      size={size}
      disabled={disabled}
    />
  );
}

export interface PrintSheet {
  room: PrintSeatingPlanProps['room'];
  seats: PrintSeatingPlanProps['seats'];
  assignments: SeatingAssignment[];
  takenByOthers?: { seatId: string; quizTitle: string }[];
  statusLabel?: string;
  attendance?: PrintAttendance;
}

/**
 * Print button for one or several rooms' seating plans: every room with seated students is printed on its own page
 * (seat grid, then the roll-number list with a signature column), all in one print dialog.
 */
export function PrintSeatingPlans({
  session,
  sheets,
  label,
  size = 'sm',
  variant = 'secondary',
  disabled,
  className,
}: {
  session: PrintSeatingPlanProps['session'];
  sheets: PrintSheet[];
  label: string;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  className?: string;
}) {
  const [printing, setPrinting] = useState(false);
  const printable = sheets.filter((sh) => sh.assignments.length > 0);

  useEffect(() => {
    if (!printing) return;
    document.body.classList.add('printing-seating');
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    // Let the portal paint before the dialog snapshots the page.
    const t = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('afterprint', done);
      document.body.classList.remove('printing-seating');
    };
  }, [printing]);

  return (
    <>
      <Button variant={variant} size={size} className={className} onClick={() => setPrinting(true)} disabled={disabled || printable.length === 0}>
        {label}
      </Button>
      {printing &&
        createPortal(
          <div className="seating-print-root" data-testid="seating-print-sheet">
            {printable.map((sh, i) => (
              <div
                key={`${sh.room.building}-${sh.room.roomNumber}`}
                style={i < printable.length - 1 ? { breakAfter: 'page', pageBreakAfter: 'always' } : undefined}
              >
                <SeatingPrintSheet
                  session={session}
                  room={sh.room}
                  seats={sh.seats}
                  assignments={sh.assignments}
                  takenByOthers={sh.takenByOthers}
                  statusLabel={sh.statusLabel}
                  attendance={sh.attendance}
                />
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** The printable sheet itself (exported for tests). Plain black-on-white so it prints well. */
export function SeatingPrintSheet({
  session,
  room,
  seats,
  assignments,
  takenByOthers,
  statusLabel,
  attendance,
}: Omit<PrintSeatingPlanProps, 'size' | 'disabled'>) {
  const bySeat = useMemo(() => new Map(assignments.map((a) => [a.seatId, a])), [assignments]);
  const takenBySeat = useMemo(() => new Map((takenByOthers ?? []).map((t) => [t.seatId, t.quizTitle])), [takenByOthers]);
  // Seats placed at their real row/column (indexes start at 0; printed numbers start at 1), so gaps stay aligned.
  const grid = useMemo(() => {
    if (seats.length === 0) return { rows: [] as number[], cols: [] as number[], at: new Map<string, (typeof seats)[number]>() };
    const minRow = Math.min(...seats.map((s) => s.rowIndex));
    const maxRow = Math.max(...seats.map((s) => s.rowIndex));
    const minCol = Math.min(...seats.map((s) => s.colIndex));
    const maxCol = Math.max(...seats.map((s) => s.colIndex));
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    return { rows: range(minRow, maxRow), cols: range(minCol, maxCol), at: new Map(seats.map((s) => [`${s.rowIndex}:${s.colIndex}`, s])) };
  }, [seats]);
  const quizzes = useMemo(() => {
    const counts = new Map<string, { title: string; count: number }>();
    for (const a of assignments) {
      const q = counts.get(a.quiz.id) ?? { title: a.quiz.title, count: 0 };
      q.count += 1;
      counts.set(a.quiz.id, q);
    }
    return [...counts.values()];
  }, [assignments]);
  const labelBySeat = useMemo(() => new Map(seats.map((s) => [s.id, seatName(s.rowIndex, s.colIndex)])), [seats]);
  const otherTitles = [...new Set((takenByOthers ?? []).map((t) => t.quizTitle))];
  const list = useMemo(
    () => [...assignments].sort((a, b) => a.student.rollNumber.localeCompare(b.student.rollNumber, undefined, { numeric: true })),
    [assignments],
  );
  const showQuizColumn = quizzes.length > 1;
  const statusText = (seatId: string) => {
    const st = attendance?.statusOf(seatId);
    return st ? STATUS_TEXT[st] : 'Not marked';
  };
  const counts = attendance
    ? {
        present: assignments.filter((a) => attendance.statusOf(a.seatId) === 'PRESENT').length,
        absent: assignments.filter((a) => attendance.statusOf(a.seatId) === 'ABSENT').length,
        unmarked: assignments.filter((a) => !attendance.statusOf(a.seatId)).length,
      }
    : null;
  const others = counts ? assignments.length - counts.present - counts.absent - counts.unmarked : 0;
  // Incidents per student (or per seat, for one filed against a seat without a named student).
  const incidentsFor = (a: SeatingAssignment) =>
    (attendance?.incidents ?? []).filter((i) => (i.studentId ? i.studentId === a.studentId : i.seatId === a.seatId));

  const head: React.CSSProperties = { fontSize: 10, fontWeight: 600, padding: '2px 4px', textAlign: 'center', color: '#374151' };
  const cell: React.CSSProperties = { border: '1px solid #000', padding: '2px 4px', fontSize: 10, textAlign: 'center', minWidth: 52 };

  return (
    <div style={{ color: '#000', background: '#fff', fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>
        {attendance ? 'Attendance' : 'Seating Plan'} — Room {room.building}-{room.roomNumber}
      </h1>
      <p style={{ fontSize: 12, margin: '4px 0' }}>
        {session.name} · {session.sessionDate.slice(0, 10)} · {formatTime(session.startTime)}–{formatTime(session.endTime)}
        {room.floor !== undefined ? ` · Floor ${room.floor}` : ''}
        {statusLabel ? ` · ${statusLabel}` : ''}
      </p>
      <p style={{ fontSize: 12, margin: '4px 0' }}>
        {quizzes.map((q) => `${q.title} (${q.count} students)`).join(' · ')} · Total {assignments.length}
      </p>
      {counts && (
        <p style={{ fontSize: 12, margin: '4px 0', fontWeight: 600 }} data-testid="print-attendance-counts">
          Present {counts.present} · Absent {counts.absent}
          {others > 0 ? ` · Other ${others}` : ''}
          {counts.unmarked > 0 ? ` · Not marked ${counts.unmarked}` : ''} · Incidents {attendance!.incidents.length}
        </p>
      )}
      {otherTitles.length > 0 && (
        <p style={{ fontSize: 12, margin: '4px 0' }}>Room shared with: {otherTitles.join(', ')} — their seats are marked &ldquo;Other exam&rdquo;.</p>
      )}
      {outOfUseSummary(seats) && (
        <p style={{ fontSize: 12, margin: '4px 0' }} data-testid="print-out-of-use-summary">
          Seats not in use: {outOfUseSummary(seats)} — marked &ldquo;✕&rdquo; on the plan; nobody sits there.
        </p>
      )}

      <table style={{ borderCollapse: 'collapse', marginTop: 10, marginBottom: 16, breakInside: 'avoid' }}>
        <thead>
          <tr>
            <th />
            <th colSpan={grid.cols.length} style={{ border: '1px solid #000', background: '#e5e7eb', fontSize: 11, padding: 3, letterSpacing: 1 }}>
              BOARD (front of the room)
            </th>
          </tr>
          <tr>
            <th style={head}>Row \ Seat</th>
            {grid.cols.map((c) => (
              <th key={c} style={head}>
                {c + 1}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.rows.map((r) => (
            <tr key={r}>
              <th style={head}>{r + 1}</th>
              {grid.cols.map((c) => {
                const seat = grid.at.get(`${r}:${c}`);
                if (!seat) return <td key={c} style={{ ...cell, border: 'none' }} />;
                if (!seat.isActive)
                  return (
                    <td key={c} style={{ ...cell, background: '#f3f4f6', color: '#4b5563', fontStyle: 'italic' }} data-testid="print-seat-out-of-use">
                      <div style={{ fontWeight: 600 }}>✕ {outOfUseLabel(seat.inactiveReason)}</div>
                      <div style={{ fontSize: 8 }}>not in use</div>
                    </td>
                  );
                const a = bySeat.get(seat.id);
                const other = takenBySeat.get(seat.id);
                return (
                  <td key={c} style={{ ...cell, background: other ? '#e5e7eb' : a && attendance?.statusOf(seat.id) === 'ABSENT' ? '#fee2e2' : undefined }}>
                    <div style={{ fontWeight: 600, display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                      <span>{a ? a.student.rollNumber : other ? 'Other exam' : '—'}</span>
                      {a && attendance && (
                        <span>
                          {attendance.statusOf(seat.id) === 'PRESENT' ? 'P' : attendance.statusOf(seat.id) === 'ABSENT' ? 'A' : attendance.statusOf(seat.id) ? statusText(seat.id).charAt(0) : '–'}
                          {incidentsFor(a).length > 0 ? ' !' : ''}
                        </span>
                      )}
                    </div>
                    {a && (
                      <div style={{ fontSize: 8, maxWidth: 72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: '0 auto' }}>
                        {a.student.name}
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 11 }}>
        <thead>
          <tr>
            {['#', 'Roll No.', 'Name', ...(showQuizColumn ? ['Quiz'] : []), 'Seat', ...(attendance ? ['Attendance', 'Incident'] : []), 'Signature'].map((h) => (
              <th key={h} style={{ border: '1px solid #000', padding: '3px 6px', textAlign: 'left' }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map((a, i) => (
            <tr key={a.id} style={{ breakInside: 'avoid' }}>
              <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{i + 1}</td>
              <td style={{ border: '1px solid #000', padding: '3px 6px', fontFamily: 'monospace' }}>{a.student.rollNumber}</td>
              <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{a.student.name}</td>
              {showQuizColumn && <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{a.quiz.title}</td>}
              <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{labelBySeat.get(a.seatId) ?? seatNameFromLabel(a.seat?.seatLabel) ?? ''}</td>
              {attendance && (
                <>
                  <td
                    style={{ border: '1px solid #000', padding: '3px 6px', fontWeight: attendance.statusOf(a.seatId) === 'ABSENT' ? 700 : undefined }}
                    data-testid="print-attendance-status"
                  >
                    {statusText(a.seatId)}
                  </td>
                  <td style={{ border: '1px solid #000', padding: '3px 6px' }}>
                    {incidentsFor(a)
                      .map((i) => humanize(String(i.incidentType)))
                      .join(', ')}
                  </td>
                </>
              )}
              <td style={{ border: '1px solid #000', padding: '3px 6px', width: 120 }} />
            </tr>
          ))}
        </tbody>
      </table>
      {attendance && (
        <div style={{ marginTop: 16, breakInside: 'avoid' }} data-testid="print-incidents">
          <h2 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 6px' }}>Incidents ({attendance.incidents.length})</h2>
          {attendance.incidents.length === 0 ? (
            <p style={{ fontSize: 11, margin: 0 }}>No incidents reported in this room.</p>
          ) : (
            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 11 }}>
              <thead>
                <tr>
                  {['Time', 'Student', 'Seat', 'Type', 'Severity', 'Status', 'Details'].map((h) => (
                    <th key={h} style={{ border: '1px solid #000', padding: '3px 6px', textAlign: 'left' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {attendance.incidents.map((i) => (
                  <tr key={i.id} style={{ breakInside: 'avoid' }}>
                    <td style={{ border: '1px solid #000', padding: '3px 6px', whiteSpace: 'nowrap' }}>
                      {new Date(i.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{i.studentLabel ?? '—'}</td>
                    <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{seatNameFromLabel(i.seatLabel) ?? '—'}</td>
                    <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{humanize(String(i.incidentType))}</td>
                    <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{humanize(i.severity)}</td>
                    <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{humanize(i.status)}</td>
                    <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{i.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      <p style={{ fontSize: 11, marginTop: 24 }}>Invigilator signature: ______________________</p>
    </div>
  );
}
