'use client';

import type { ReactNode } from 'react';

export interface GridSeat {
  id: string;
  rowIndex: number;
  colIndex: number;
  seatLabel: string;
}

export interface SeatGridProps<S extends GridSeat> {
  seats: S[];
  /** Draws one seat. Return `null` to leave the cell blank (e.g. an inactive seat). */
  renderSeat: (seat: S) => ReactNode;
  /** `sm` (32px) for review screens, `lg` (44px) touch targets, `name` (104×58px) for cells showing a student's name and roll number, `tile` (104×62px) for seat code + roll number + name. */
  size?: 'sm' | 'lg' | 'name' | 'tile';
  /** Shows the "front of the room" bar above the seats. Default true. */
  showFront?: boolean;
  /** Text of the front bar. Default "Front of the room". */
  frontLabel?: string;
}

const CELL_PX = { sm: { w: 32, h: 32 }, lg: { w: 44, h: 44 }, name: { w: 104, h: 58 }, tile: { w: 104, h: 62 } } as const;

/** Row letter as used in seat labels ("A" for "A12"), if the label starts with letters. */
function rowLetter(label: string | undefined): string | null {
  const match = label?.match(/^[A-Za-z]+/);
  return match ? match[0].toUpperCase() : null;
}

/**
 * Room seat layout shared by every seat grid: a "front of the room" bar, column numbers along the top, row numbers
 * down both sides, and each seat placed at its real row/column, so gaps (missing or inactive seats) stay aligned.
 * Row and column numbers start at 1 (the database's indexes start at 0).
 */
export function SeatGrid<S extends GridSeat>({
  seats,
  renderSeat,
  size = 'sm',
  showFront = true,
  frontLabel = 'Front of the room',
}: SeatGridProps<S>) {
  if (seats.length === 0) return null;

  const minRow = Math.min(...seats.map((s) => s.rowIndex));
  const maxRow = Math.max(...seats.map((s) => s.rowIndex));
  const minCol = Math.min(...seats.map((s) => s.colIndex));
  const maxCol = Math.max(...seats.map((s) => s.colIndex));
  const rowCount = maxRow - minRow + 1;
  const colCount = maxCol - minCol + 1;
  const cell = CELL_PX[size];

  const letterByRow = new Map<number, string | null>();
  for (const s of seats) if (!letterByRow.has(s.rowIndex)) letterByRow.set(s.rowIndex, rowLetter(s.seatLabel));

  const gutter = 'flex items-center justify-center text-[11px] font-medium tabular-nums text-text-subtle select-none';

  return (
    <div className="overflow-x-auto pb-1">
      <div
        className="inline-grid gap-1 rounded-lg border border-border bg-neutral-50 p-2"
        style={{
          gridTemplateColumns: `28px repeat(${colCount}, ${cell.w}px) 28px`,
          gridTemplateRows: `${showFront ? '22px ' : ''}18px repeat(${rowCount}, ${cell.h}px) 18px`,
        }}
        data-testid="seat-grid"
      >
        {showFront && (
          <div
            className="flex items-center justify-center rounded border border-neutral-300 bg-neutral-200 text-[11px] font-semibold uppercase tracking-wider text-text-muted"
            style={{ gridColumn: `2 / span ${colCount}`, gridRow: 1 }}
          >
            {frontLabel}
          </div>
        )}

        {/* Column numbers, top and bottom. */}
        {Array.from({ length: colCount }, (_, i) => (
          <div key={`ct${i}`} className={gutter} style={{ gridColumn: i + 2, gridRow: showFront ? 2 : 1 }} aria-hidden="true">
            {minCol + i + 1}
          </div>
        ))}
        {Array.from({ length: colCount }, (_, i) => (
          <div key={`cb${i}`} className={gutter} style={{ gridColumn: i + 2, gridRow: (showFront ? 3 : 2) + rowCount }} aria-hidden="true">
            {minCol + i + 1}
          </div>
        ))}

        {/* Row numbers, left and right (with the row's letter when seat labels use one). */}
        {Array.from({ length: rowCount }, (_, i) => {
          const rowIndex = minRow + i;
          const letter = letterByRow.get(rowIndex);
          const gridRow = (showFront ? 3 : 2) + i;
          const label = (
            <span className="flex flex-col items-center leading-none">
              <span>{rowIndex + 1}</span>
              {letter && <span className="mt-0.5 text-[11px] font-normal text-text-subtle/80">{letter}</span>}
            </span>
          );
          return [
            <div
              key={`rl${i}`}
              className={gutter}
              style={{ gridColumn: 1, gridRow }}
              title={`Row ${rowIndex + 1}${letter ? ` (${letter})` : ''}`}
              aria-hidden="true"
            >
              {label}
            </div>,
            <div key={`rr${i}`} className={gutter} style={{ gridColumn: colCount + 2, gridRow }} aria-hidden="true">
              {label}
            </div>,
          ];
        })}

        {seats.map((seat) => {
          const content = renderSeat(seat);
          if (content === null) return null;
          return (
            <div
              key={seat.id}
              className="flex"
              style={{ gridColumn: seat.colIndex - minCol + 2, gridRow: (showFront ? 3 : 2) + seat.rowIndex - minRow }}
            >
              {content}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Shared look for one seat box inside `SeatGrid`; callers add colors and click behaviour. */
export function seatBoxClass(size: 'sm' | 'lg' | 'name' | 'tile' = 'sm'): string {
  return [
    'flex h-full w-full items-center justify-center rounded-md border font-medium transition',
    size === 'name' ? 'px-1 text-center text-[11px] leading-tight' : size === 'lg' ? 'font-mono text-xs' : 'font-mono text-[11px]',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1',
  ].join(' ');
}
