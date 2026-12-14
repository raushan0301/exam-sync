import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SeatMap } from '@/components/seating/SeatMap';

const seat = (row: number, col: number, isActive = true) => ({
  id: `s${row}-${col}`,
  rowIndex: row,
  colIndex: col,
  seatLabel: `${String.fromCharCode(65 + row)}${col + 1}`,
  isActive,
  isAccessible: false,
});

describe('SeatMap grid', () => {
  it('shows the front of the room, 1-based column and row numbers, and a seat summary', () => {
    const seats = [seat(0, 0), seat(0, 1), seat(0, 2), seat(1, 0), seat(1, 1, false), seat(1, 2)];
    render(<SeatMap seats={seats} assignments={[]} />);
    const grid = screen.getByTestId('seat-grid');
    expect(within(grid).getByText('Board')).toBeInTheDocument();
    // Seat numbers along the top (1..3), row numbers down the left (1..2) — numbers only, no letters.
    expect(within(grid).getAllByText('3')).toHaveLength(1);
    expect(within(grid).getByTitle('Seat 3')).toHaveTextContent('3');
    expect(within(grid).getByTitle('Row 2')).toHaveTextContent('2');
    expect(within(grid).queryByText('B')).toBeNull();
    // Inactive seat B2 is a blank cell, not a box.
    expect(screen.queryByRole('button', { name: /Row 2 · Seat 2/ })).toBeNull();
    expect(screen.getByTestId('seat-summary')).toHaveTextContent('5 seats · 0 occupied · 5 empty');
  });
});
