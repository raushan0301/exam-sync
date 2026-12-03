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
    expect(within(grid).getByText('Front of the room')).toBeInTheDocument();
    // Column numbers top and bottom: 1..3 twice.
    expect(within(grid).getAllByText('3')).toHaveLength(2);
    // Row numbers left and right, with the row letter.
    expect(within(grid).getAllByTitle('Row 2 (B)')).toHaveLength(1);
    // Inactive seat B2 is a blank cell, not a box.
    expect(screen.queryByRole('button', { name: /Seat B2/ })).toBeNull();
    expect(screen.getByTestId('seat-summary')).toHaveTextContent('5 seats · 0 occupied · 5 empty');
  });
});
