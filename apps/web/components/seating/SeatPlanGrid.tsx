'use client';

import { useMemo, useState } from 'react';
import type { SeatingAssignment } from '@/lib/queries/types';
import { seatName } from '@/lib/seat-name';
import { SeatGrid } from './SeatGrid';
import { OutOfUseSeat } from './OutOfUseSeat';
import { outOfUseSummary } from '@/lib/seat-out-of-use';

/** How one quiz (subject) is drawn: a light tint, its border/text colour, and a letter for colour-blind readers. */
export interface SubjectStyle {
  letter: string;
  label: string;
  bg: string;
  border: string;
  text: string;
}

// Light tints with a strong border/text — readable in print and for colour-blind readers (the letter carries the meaning too).
export const SUBJECT_PALETTE: Omit<SubjectStyle, 'letter' | 'label'>[] = [
  { bg: '#e7f5f0', border: '#7cc4ad', text: '#1d6a52' }, // teal
  { bg: '#fdf3dd', border: '#e7bf6a', text: '#875a0c' }, // amber
  { bg: '#e8f0fb', border: '#8fb3e3', text: '#1f4f8f' }, // blue
  { bg: '#fbe9ef', border: '#e69ab4', text: '#8f2148' }, // rose
  { bg: '#f1ebfb', border: '#b9a0e6', text: '#5a3597' }, // violet
  { bg: '#eef6e0', border: '#a9cf73', text: '#4b6b17' }, // lime
];

/**
 * Colours and letters per quiz, in the order given (the session's quiz order), so a subject keeps its colour across
 * rooms. Letters are the title's first letter; on a clash the next unused letter of the title, then A, B, C….
 */
export function buildSubjectStyles(quizzes: { id: string; title: string }[]): Map<string, SubjectStyle> {
  const used = new Set<string>();
  const map = new Map<string, SubjectStyle>();
  quizzes.forEach((q, i) => {
    const letters = q.title.toUpperCase().replace(/[^A-Z]/g, '');
    let letter = [...letters].find((c) => !used.has(c));
    if (!letter) letter = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((c) => !used.has(c)) ?? '?';
    used.add(letter);
    map.set(q.id, { ...SUBJECT_PALETTE[i % SUBJECT_PALETTE.length], letter, label: q.title });
  });
  return map;
}

const FALLBACK_STYLE: SubjectStyle = { bg: '#f0f1f3', border: '#c9ced5', text: '#4b525c', letter: '?', label: 'Other' };

export interface SeatPlanGridProps {
  seats: { id: string; rowIndex: number; colIndex: number; seatLabel: string; isActive: boolean; isAccessible: boolean; inactiveReason?: string | null }[];
  assignments: SeatingAssignment[];
  subjectStyles: Map<string, SubjectStyle>;
  /** Seats used by another exam sharing the room at this time — drawn grey with that quiz's title, never clickable. */
  takenByOthers?: { seatId: string; quizTitle: string }[];
  /** Section label per batch id, for the seat popover ("2024 A/A1"). */
  batchLabels?: Map<string, string>;
}

/**
 * Seating review map: the room as seen from the front (a "Front / Board" bar), rows and columns numbered, each seat a
 * tile with the roll number and name (no seat code: the rulers give the row and seat number), tinted by subject with the subject's letter. Empty seats are dotted
 * outlines. Clicking a seat shows who sits there — read-only: there is no swap/reassign.
 */
export function SeatPlanGrid({ seats, assignments, subjectStyles, takenByOthers, batchLabels }: SeatPlanGridProps) {
  const [openSeatId, setOpenSeatId] = useState<string | null>(null);
  const bySeat = useMemo(() => new Map(assignments.map((a) => [a.seatId, a])), [assignments]);
  const takenBySeat = useMemo(() => new Map((takenByOthers ?? []).map((t) => [t.seatId, t.quizTitle])), [takenByOthers]);

  if (seats.length === 0) return <p className="text-sm text-text-muted">This room has no seats configured.</p>;

  const active = seats.filter((s) => s.isActive);
  const occupied = active.filter((s) => bySeat.has(s.id)).length;
  const taken = active.filter((s) => !bySeat.has(s.id) && takenBySeat.has(s.id)).length;
  const outOfUse = outOfUseSummary(seats);
  const openSeat = openSeatId ? seats.find((s) => s.id === openSeatId) : undefined;
  const openAssignment = openSeatId ? bySeat.get(openSeatId) : undefined;
  const openStyle = openAssignment ? (subjectStyles.get(openAssignment.quizId) ?? FALLBACK_STYLE) : undefined;

  return (
    <div className="flex flex-col gap-3">
      <SeatGrid
        seats={seats}
        size="tile"
        frontLabel="Board"
        renderSeat={(seat) => {
          if (!seat.isActive) return <OutOfUseSeat seat={seat} />;
          const a = bySeat.get(seat.id);
          const takenBy = a ? undefined : takenBySeat.get(seat.id);
          const name = seatName(seat.rowIndex, seat.colIndex);
          const tile = 'flex h-full w-full flex-col justify-between rounded-md border px-1.5 py-1 text-left font-mono text-[12px] leading-tight';
          if (takenBy) {
            return (
              <div
                role="img"
                data-testid="seat-taken-by-other"
                title={`${name} — used by ${takenBy}`}
                aria-label={`${name}, used by another exam: ${takenBy}`}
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
                className={`${tile.replace('justify-between', 'justify-center')} items-center border-dashed border-neutral-300 bg-surface text-text-subtle ${seat.isAccessible ? 'ring-2 ring-info-border' : ''}`}
              >
                <span className="font-sans text-[11px]">Empty</span>
              </div>
            );
          }
          const style = subjectStyles.get(a.quizId) ?? FALLBACK_STYLE;
          return (
            <button
              type="button"
              onClick={() => setOpenSeatId(seat.id)}
              title={`${name} · ${a.student.name} · ${a.student.rollNumber} · ${a.quiz.title}${batchLabels?.get(a.student.batchId) ? ` · ${batchLabels.get(a.student.batchId)}` : ''}`}
              aria-label={`${name}, occupied by ${a.student.name} (${a.student.rollNumber}), ${a.quiz.title}`}
              className={`${tile} cursor-pointer transition hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                openSeatId === seat.id ? 'ring-2 ring-neutral-900' : ''
              } ${seat.isAccessible ? 'outline outline-2 outline-offset-1 outline-info-border' : ''}`}
              style={{ backgroundColor: style.bg, borderColor: style.border, color: style.text }}
            >
              <span className="flex items-center justify-between gap-1 font-semibold">
                <span className="truncate text-text">{a.student.rollNumber}</span>
                <span aria-hidden="true">{style.letter}</span>
              </span>
              <span className="truncate font-sans text-[11px] text-text-muted" data-testid="seat-student-name">
                {a.student.name}
              </span>
            </button>
          );
        }}
      />

      <p className="text-xs text-text-muted" data-testid="seat-summary">
        {active.length} seats · {occupied} occupied · {active.length - occupied - taken} empty
        {taken > 0 ? ` · ${taken} used by another exam` : ''}
        {outOfUse ? ` · ${outOfUse}` : ''}
      </p>

      {openSeat && openAssignment && openStyle && (
        <div
          role="dialog"
          aria-label={`${seatName(openSeat.rowIndex, openSeat.colIndex)} details`}
          className="w-fit min-w-56 rounded-lg border border-border bg-surface p-3 text-sm shadow-md"
        >
          <div className="mb-2 flex items-center justify-between gap-4">
            <span className="font-semibold text-text">{seatName(openSeat.rowIndex, openSeat.colIndex)}</span>
            <button type="button" onClick={() => setOpenSeatId(null)} className="text-xs text-text-muted hover:text-text" aria-label="Close">
              Close
            </button>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            <dt className="text-text-muted">Student</dt>
            <dd className="text-text">{openAssignment.student.name}</dd>
            <dt className="text-text-muted">Roll No.</dt>
            <dd className="font-mono text-text">{openAssignment.student.rollNumber}</dd>
            <dt className="text-text-muted">Subject</dt>
            <dd className="text-text">
              <span
                className="mr-1 inline-flex h-4 w-4 items-center justify-center rounded-sm border font-mono text-[11px] font-semibold"
                style={{ backgroundColor: openStyle.bg, borderColor: openStyle.border, color: openStyle.text }}
                aria-hidden="true"
              >
                {openStyle.letter}
              </span>
              {openAssignment.quiz.title}
            </dd>
            {batchLabels?.get(openAssignment.student.batchId) && (
              <>
                <dt className="text-text-muted">Section</dt>
                <dd className="text-text">{batchLabels.get(openAssignment.student.batchId)}</dd>
              </>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}

/** Legend chip for one subject: its letter in its colour, then the name. */
export function SubjectLegendItem({ style }: { style: SubjectStyle }) {
  return (
    <span className="flex items-center gap-1.5">
      <span
        className="inline-flex h-4 w-4 items-center justify-center rounded-sm border font-mono text-[11px] font-semibold"
        style={{ backgroundColor: style.bg, borderColor: style.border, color: style.text }}
        aria-hidden="true"
      >
        {style.letter}
      </span>
      {style.label}
    </span>
  );
}
