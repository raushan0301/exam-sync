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
    // Column numbers along the top (1..3), row numbers down the left (1..2) — numbers only, no letters.
    expect(within(grid).getAllByText('3')).toHaveLength(1);
    expect(within(grid).getByTitle('Column 3')).toHaveTextContent('3');
    expect(within(grid).getByTitle('Row 2')).toHaveTextContent('2');
    expect(within(grid).queryByText('B')).toBeNull();
    // Inactive seat B2 is a blank cell, not a box.
    expect(screen.queryByRole('button', { name: /Row 2 · Column 2/ })).toBeNull();
    expect(screen.getByTestId('seat-summary')).toHaveTextContent('5 seats · 0 occupied · 5 empty');
  });
});

describe('SeatMap colours (eye comfort)', () => {
  const s0 = seat(0, 0);
  const s1 = seat(0, 1);
  const s2 = seat(0, 2);
  const assign = (st: ReturnType<typeof seat>, n: number) =>
    ({
      id: `a${n}`,
      seatingPlanId: 'p1',
      studentId: `st${n}`,
      quizId: 'q1',
      seatId: st.id,
      createdAt: '',
      seat: st,
      student: { id: `st${n}`, name: `Student ${n}`, rollNumber: `10${n}` },
      quiz: { id: 'q1', title: 'DBMS' },
    }) as unknown as import('@/lib/queries/types').SeatingAssignment;

  it('draws occupied seats as soft tints with dark same-hue text, never white text on a solid fill', () => {
    const attendance = new Map([[s0.id, { status: 'PRESENT' }], [s1.id, { status: 'ABSENT' }]]) as unknown as Map<
      string,
      import('@/lib/queries/types').Attendance
    >;
    render(
      <SeatMap
        seats={[s0, s1, s2]}
        assignments={[assign(s0, 1), assign(s1, 2), assign(s2, 3)]}
        coloring="attendance"
        attendanceBySeatId={attendance}
        onAttendanceSeatClick={() => undefined}
      />,
    );
    const seatButton = (n: number) => screen.getByText(`Student ${n}`).closest('button') as HTMLButtonElement;
    // Present: soft green, Absent: soft red, not yet marked: soft grey — each with dark text in the same hue.
    expect(seatButton(1)).toHaveStyle({ backgroundColor: '#eaf6ee', color: '#1e6b3a' });
    expect(seatButton(2)).toHaveStyle({ backgroundColor: '#fbeaea', color: '#9c2626' });
    expect(seatButton(3)).toHaveStyle({ backgroundColor: '#f0f1f3', color: '#4b525c' });
    for (const n of [1, 2, 3]) expect(seatButton(n).className).not.toContain('text-white');
  });

  it('gives two different subjects two different soft colours', () => {
    const s1q = { ...assign(s1, 2), quizId: 'q2', quiz: { id: 'q2', title: 'Operating Systems' } } as unknown as import('@/lib/queries/types').SeatingAssignment;
    render(<SeatMap seats={[s0, s1]} assignments={[assign(s0, 1), s1q]} />);
    const [a, b] = screen.getAllByRole('button').filter((x) => x.getAttribute('aria-label')?.includes('Row 1'));
    expect(a.style.backgroundColor).not.toBe('');
    expect(a.style.backgroundColor).not.toBe(b.style.backgroundColor);
  });

  it('colours papers in the session order, like the seating page, even when a room has only some of them', () => {
    const order = ['another-quiz', assign(s0, 1).quiz.id];
    render(<SeatMap seats={[s0]} assignments={[assign(s0, 1)]} quizOrder={order} />);
    const seat = screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.includes('Row 1')) as HTMLButtonElement;
    expect(seat.style.backgroundColor).toBe('rgb(253, 243, 221)'); // second in the session: amber
  });

  it('subject colouring uses the seating plan grid\'s soft palette', () => {
    render(<SeatMap seats={[s0]} assignments={[assign(s0, 1)]} />);
    const button = screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.includes('Row 1')) as HTMLButtonElement;
    const bg = button.style.backgroundColor;
    expect(['rgb(231, 245, 240)', 'rgb(253, 243, 221)', 'rgb(232, 240, 251)', 'rgb(251, 233, 239)', 'rgb(241, 235, 251)', 'rgb(238, 246, 224)']).toContain(bg);
  });
});
