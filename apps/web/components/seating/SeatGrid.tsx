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
  /** Text of the front bar. Default "Board". */
  frontLabel?: string;
}

const CELL_PX = { sm: { w: 32, h: 32 }, lg: { w: 44, h: 44 }, name: { w: 104, h: 58 }, tile: { w: 104, h: 62 } } as const;

/**
 * Room seat layout shared by every seat grid: a "front of the room" bar, seat (column) numbers along the top, row
 * numbers down the left, and each seat placed at its real row/column, so gaps (missing or inactive seats) stay
 * aligned. Numbers start at 1 (the database's indexes start at 0). Seats themselves carry no codes: a seat is "Row 3 ·
 * Seat 12" — read off the two rulers (see lib/seat-name.ts).
 */
export function SeatGrid<S extends GridSeat>({
  seats,
  renderSeat,
  size = 'sm',
  showFront = true,
  frontLabel = 'Board',
}: SeatGridProps<S>) {
  if (seats.length === 0) return null;

  const minRow = Math.min(...seats.map((s) => s.rowIndex));
  const maxRow = Math.max(...seats.map((s) => s.rowIndex));
  const minCol = Math.min(...seats.map((s) => s.colIndex));
  const maxCol = Math.max(...seats.map((s) => s.colIndex));
  const rowCount = maxRow - minRow + 1;
  const colCount = maxCol - minCol + 1;
  const cell = CELL_PX[size];

  const gutter = 'flex items-center justify-center text-xs font-medium tabular-nums text-text-subtle select-none';

  return (
    <div className="overflow-x-auto pb-1">
      <div
        className="inline-grid gap-1 rounded-lg border border-border bg-neutral-50 p-2"
        style={{
          gridTemplateColumns: `28px repeat(${colCount}, ${cell.w}px)`,
          gridTemplateRows: `${showFront ? '30px ' : ''}20px repeat(${rowCount}, ${cell.h}px)`,
        }}
        data-testid="seat-grid"
      >
        {showFront && (
          <div className="flex flex-col items-center justify-end gap-1" style={{ gridColumn: `2 / span ${colCount}`, gridRow: 1 }}>
            <span className="text-[11px] font-medium uppercase tracking-wide text-text-subtle">{frontLabel}</span>
            <span className="h-1.5 w-full rounded-full bg-primary-200" aria-hidden="true" />
          </div>
        )}

        {/* Seat numbers along the top. */}
        {Array.from({ length: colCount }, (_, i) => (
          <div
            key={`ct${i}`}
            className={gutter}
            style={{ gridColumn: i + 2, gridRow: showFront ? 2 : 1 }}
            title={`Seat ${minCol + i + 1}`}
            aria-hidden="true"
          >
            {minCol + i + 1}
          </div>
        ))}

        {/* Row numbers down the left. */}
        {Array.from({ length: rowCount }, (_, i) => (
          <div
            key={`rl${i}`}
            className={gutter}
            style={{ gridColumn: 1, gridRow: (showFront ? 3 : 2) + i }}
            title={`Row ${minRow + i + 1}`}
            aria-hidden="true"
          >
            {minRow + i + 1}
          </div>
        ))}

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
