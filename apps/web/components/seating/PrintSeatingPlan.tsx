'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui';
import { formatTime } from '@/lib/format-time';
import type { SeatingAssignment } from '@/lib/queries/types';

export interface PrintSeatingPlanProps {
  session: { name: string; sessionDate: string; startTime: string; endTime: string };
  room: { building: string; roomNumber: string; floor?: number };
  /** Every seat in the room (from `useRoomSeats`). */
  seats: { id: string; rowIndex: number; colIndex: number; seatLabel: string; isActive: boolean }[];
  assignments: SeatingAssignment[];
  /** Seats used by another exam sharing the room (`SeatingPlan.takenByOthers`). */
  takenByOthers?: { seatId: string; quizTitle: string }[];
  /** e.g. "Draft" / "Finalized" — printed in the header so a draft copy is never mistaken for the final one. */
  statusLabel?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
}

/**
 * "Print" button for one room's seating plan. Renders a print-only sheet
 * (header, seat grid with roll numbers, and a roll-number-ordered list with
 * a signature column) into <body>, then opens the browser's print dialog —
 * which also offers "Save as PDF". Everything else on the page is hidden
 * while printing (see `.seating-print-root` in styles/globals.css).
 */
export function PrintSeatingPlan({ session, room, seats, assignments, takenByOthers, statusLabel, size = 'sm', disabled }: PrintSeatingPlanProps) {
  const [printing, setPrinting] = useState(false);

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
      <Button variant="secondary" size={size} onClick={() => setPrinting(true)} disabled={disabled || assignments.length === 0}>
        Print
      </Button>
      {printing &&
        createPortal(
          <div className="seating-print-root" data-testid="seating-print-sheet">
            <SeatingPrintSheet
              session={session}
              room={room}
              seats={seats}
              assignments={assignments}
              takenByOthers={takenByOthers}
              statusLabel={statusLabel}
            />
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
}: Omit<PrintSeatingPlanProps, 'size' | 'disabled'>) {
  const bySeat = useMemo(() => new Map(assignments.map((a) => [a.seatId, a])), [assignments]);
  const takenBySeat = useMemo(() => new Map((takenByOthers ?? []).map((t) => [t.seatId, t.quizTitle])), [takenByOthers]);
  const rows = useMemo(() => {
    const map = new Map<number, typeof seats>();
    for (const s of seats) map.set(s.rowIndex, [...(map.get(s.rowIndex) ?? []), s]);
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => [...r].sort((a, b) => a.colIndex - b.colIndex));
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
  const labelBySeat = useMemo(() => new Map(seats.map((s) => [s.id, s.seatLabel])), [seats]);
  const otherTitles = [...new Set((takenByOthers ?? []).map((t) => t.quizTitle))];
  const list = useMemo(
    () => [...assignments].sort((a, b) => a.student.rollNumber.localeCompare(b.student.rollNumber, undefined, { numeric: true })),
    [assignments],
  );
  const showQuizColumn = quizzes.length > 1;

  const cell: React.CSSProperties = { border: '1px solid #000', padding: '2px 4px', fontSize: 10, textAlign: 'center', minWidth: 52 };

  return (
    <div style={{ color: '#000', background: '#fff', fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Seating Plan — Room {room.building}-{room.roomNumber}</h1>
      <p style={{ fontSize: 12, margin: '4px 0' }}>
        {session.name} · {session.sessionDate.slice(0, 10)} · {formatTime(session.startTime)}–{formatTime(session.endTime)}
        {room.floor !== undefined ? ` · Floor ${room.floor}` : ''}
        {statusLabel ? ` · ${statusLabel}` : ''}
      </p>
      <p style={{ fontSize: 12, margin: '4px 0' }}>
        {quizzes.map((q) => `${q.title} (${q.count} students)`).join(' · ')} · Total {assignments.length}
      </p>
      {otherTitles.length > 0 && (
        <p style={{ fontSize: 12, margin: '4px 0' }}>
          Room shared with: {otherTitles.join(', ')} — their seats are marked &ldquo;Other exam&rdquo;.
        </p>
      )}

      <p style={{ fontSize: 11, margin: '10px 0 4px', fontWeight: 600 }}>Front of the room</p>
      <table style={{ borderCollapse: 'collapse', marginBottom: 16, breakInside: 'avoid' }}>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((seat) => {
                if (!seat.isActive) return <td key={seat.id} style={{ ...cell, border: 'none' }} />;
                const a = bySeat.get(seat.id);
                const other = takenBySeat.get(seat.id);
                return (
                  <td key={seat.id} style={{ ...cell, background: other ? '#e5e7eb' : undefined }}>
                    <div style={{ fontWeight: 600 }}>{seat.seatLabel}</div>
                    <div>{a ? a.student.rollNumber : other ? 'Other exam' : '—'}</div>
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
            {['#', 'Roll No.', 'Name', ...(showQuizColumn ? ['Quiz'] : []), 'Seat', 'Signature'].map((h) => (
              <th key={h} style={{ border: '1px solid #000', padding: '3px 6px', textAlign: 'left' }}>{h}</th>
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
              <td style={{ border: '1px solid #000', padding: '3px 6px' }}>{labelBySeat.get(a.seatId) ?? a.seat?.seatLabel ?? ''}</td>
              <td style={{ border: '1px solid #000', padding: '3px 6px', width: 120 }} />
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ fontSize: 11, marginTop: 24 }}>Invigilator signature: ______________________</p>
    </div>
  );
}
