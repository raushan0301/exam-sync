'use client';

import type { RoomAvailabilityRow } from '@/lib/queries/types';

/**
 * "3 of 42 seats free" — so the admin sees a room that other exams have taken seats from (it may now hold fewer
 * students than when the faculty requested it) before approving. Shown only when some seats are used by others.
 */
export function SeatsFreeLine({ row, className = '' }: { row: Pick<RoomAvailabilityRow, 'fullSeats' | 'freeSeats'>; className?: string }) {
  if (row.fullSeats === undefined || row.freeSeats === undefined || row.freeSeats >= row.fullSeats) return null;
  return (
    <p className={`${className} text-xs ${row.freeSeats === 0 ? 'text-danger-text' : 'text-warning-text'}`} data-testid="seats-free">
      {row.freeSeats} of {row.fullSeats} seats free at this time — other exams use {row.fullSeats - row.freeSeats}.
    </p>
  );
}
