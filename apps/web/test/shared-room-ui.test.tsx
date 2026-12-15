import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { groupDutiesByRoom } from '@/lib/group-duties';
import { SeatMap } from '@/components/seating/SeatMap';
import { PrintSeatingPlan, PrintSeatingPlans, SeatingPrintSheet } from '@/components/seating/PrintSeatingPlan';
import type { InvigilatorDuty, SeatingAssignment } from '@/lib/queries/types';

const NOW = '2026-01-01T00:00:00.000Z';

function duty(id: string, sessionId: string, start: string, end: string, overrides: Partial<InvigilatorDuty> = {}): InvigilatorDuty {
  return {
    id,
    examSessionId: sessionId,
    roomId: 'room-1',
    facultyId: 'fac-1',
    role: 'LEAD_INVIGILATOR',
    assignedAt: NOW,
    createdAt: NOW,
    examSession: { name: sessionId, sessionDate: '2026-03-01', startTime: start, endTime: end, status: 'FINALIZED' },
    room: { building: 'B', roomNumber: '107' },
    ...overrides,
  };
}

describe('groupDutiesByRoom', () => {
  it('puts two sessions in the same room at overlapping times in one group', () => {
    const groups = groupDutiesByRoom([duty('d1', 's1', '09:00:00', '11:00:00'), duty('d2', 's2', '10:00:00', '12:00:00')]);
    expect(groups).toHaveLength(1);
    expect(groups[0].duties.map((d) => d.id)).toEqual(['d1', 'd2']);
  });

  it('keeps back-to-back sessions, other rooms and other dates apart', () => {
    const groups = groupDutiesByRoom([
      duty('d1', 's1', '09:00:00', '11:00:00'),
      duty('d2', 's2', '11:00:00', '12:00:00'),
      duty('d3', 's3', '09:00:00', '11:00:00', { roomId: 'room-2' }),
      duty('d4', 's4', '09:00:00', '11:00:00', {
        examSession: { name: 's4', sessionDate: '2026-03-02', startTime: '09:00:00', endTime: '11:00:00', status: 'FINALIZED' },
      }),
    ]);
    expect(groups).toHaveLength(4);
  });
});

const seats = [
  { id: 'seat-1', rowIndex: 0, colIndex: 0, seatLabel: 'A1', isActive: true, isAccessible: false },
  { id: 'seat-2', rowIndex: 0, colIndex: 1, seatLabel: 'A2', isActive: true, isAccessible: false },
  { id: 'seat-3', rowIndex: 0, colIndex: 2, seatLabel: 'A3', isActive: true, isAccessible: false },
];

function assignment(seatId: string, roll: string, name: string): SeatingAssignment {
  return {
    id: `as-${seatId}`,
    seatingPlanId: 'plan-1',
    studentId: `stu-${roll}`,
    quizId: 'quiz-b',
    seatId,
    createdAt: NOW,
    seat: { id: seatId, roomId: 'room-1', seatLabel: seatId === 'seat-1' ? 'A1' : 'A3', rowIndex: 0, colIndex: 0, isAccessible: false, isActive: true, createdAt: NOW, updatedAt: NOW },
    student: { id: `stu-${roll}`, name, rollNumber: roll } as SeatingAssignment['student'],
    quiz: { id: 'quiz-b', title: 'Operating Systems' },
  };
}

describe('SeatMap — seats used by another exam sharing the room', () => {
  it('greys them out with the other quiz name', () => {
    render(
      <SeatMap
        seats={seats}
        assignments={[assignment('seat-1', 'R1', 'Asha')]}
        takenByOthers={[{ seatId: 'seat-2', quizTitle: 'DBMS' }]}
      />,
    );
    const taken = screen.getByTestId('seat-taken-by-other');
    expect(taken).toHaveAttribute('aria-label', 'Row 1 · Column 2, used by another exam: DBMS');
    expect(screen.getByTestId('taken-by-others-legend')).toHaveTextContent('DBMS');
  });
});

describe('Seating plan print', () => {
  const session = { name: 'Mid-sem', sessionDate: '2026-03-01', startTime: '09:00:00', endTime: '11:00:00' };
  const room = { building: 'B', roomNumber: '107', floor: 1 };

  it('prints the header, the grid with roll numbers, and a roll-ordered list', () => {
    render(
      <SeatingPrintSheet
        session={session}
        room={room}
        seats={seats}
        assignments={[assignment('seat-3', 'R2', 'Bina'), assignment('seat-1', 'R1', 'Asha')]}
        takenByOthers={[{ seatId: 'seat-2', quizTitle: 'DBMS' }]}
        statusLabel="Finalized"
      />,
    );
    expect(screen.getByRole('heading', { name: 'Seating Plan — Room B-107' })).toBeInTheDocument();
    expect(screen.getByText(/Mid-sem · 2026-03-01/)).toHaveTextContent('Finalized');
    expect(screen.getByText(/Room shared with: DBMS/)).toBeInTheDocument();
    expect(screen.getByText('Other exam')).toBeInTheDocument();
    const rows = screen.getAllByRole('table')[1].querySelectorAll('tbody tr');
    expect(within(rows[0] as HTMLElement).getByText('R1')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).queryByText('Row 1 · Column 1')).toBeNull(); // the grid shows where each student sits; no seat column in the list
    expect(within(rows[1] as HTMLElement).getByText('Bina')).toBeInTheDocument();
  });

  it('opens the browser print dialog', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<PrintSeatingPlan session={session} room={room} seats={seats} assignments={[assignment('seat-1', 'R1', 'Asha')]} />);

    await user.click(screen.getByRole('button', { name: 'Print' }));
    expect(screen.getByTestId('seating-print-sheet')).toBeInTheDocument();
    vi.advanceTimersByTime(100);
    expect(print).toHaveBeenCalled();
    print.mockRestore();
    vi.useRealTimers();
  });

  it('prints every seated room on its own page with Print All Rooms', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <PrintSeatingPlans
        session={session}
        label="Print All Rooms (2)"
        sheets={[
          { room, seats, assignments: [assignment('seat-1', 'R1', 'Asha')] },
          { room: { building: 'B', roomNumber: '108' }, seats, assignments: [assignment('seat-3', 'R2', 'Bina')] },
          // A room with nobody seated is left out.
          { room: { building: 'B', roomNumber: '109' }, seats, assignments: [] },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Print All Rooms (2)' }));
    const sheet = screen.getByTestId('seating-print-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Seating Plan — Room B-107' })).toBeInTheDocument();
    expect(within(sheet).getByRole('heading', { name: 'Seating Plan — Room B-108' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('heading', { name: 'Seating Plan — Room B-109' })).toBeNull();
    vi.advanceTimersByTime(100);
    expect(print).toHaveBeenCalledTimes(1);
    print.mockRestore();
    vi.useRealTimers();
  });

  it('is disabled when nobody is seated yet', () => {
    render(<PrintSeatingPlan session={session} room={room} seats={seats} assignments={[]} />);
    expect(screen.getByRole('button', { name: 'Print' })).toBeDisabled();
  });
});

describe('SeatingPrintSheet — attendance record', () => {
  const session = { name: 'Mid-sem', sessionDate: '2026-03-01', startTime: '1970-01-01T09:00:00.000Z', endTime: '1970-01-01T11:00:00.000Z' };
  const room = { building: 'B', roomNumber: '107' };

  it('prints each student as Present / Absent, the counts, names in the grid and the incidents', () => {
    const status: Record<string, 'PRESENT' | 'ABSENT'> = { 'seat-1': 'PRESENT', 'seat-3': 'ABSENT' };
    render(
      <SeatingPrintSheet
        session={session}
        room={room}
        seats={seats}
        assignments={[assignment('seat-1', 'R1', 'Asha'), assignment('seat-3', 'R2', 'Bina')]}
        attendance={{
          statusOf: (id) => status[id],
          incidents: [
            {
              id: 'inc-1',
              incidentType: 'MOBILE_PHONE',
              severity: 'HIGH',
              status: 'OPEN',
              studentId: 'stu-R1',
              seatId: 'seat-1',
              description: 'Phone found in pocket',
              createdAt: NOW,
              studentLabel: 'Asha (R1)',
              seatLabel: 'A1',
            },
          ],
        }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Attendance — Room B-107' })).toBeInTheDocument();
    expect(screen.getByTestId('print-attendance-counts')).toHaveTextContent('Present 1 · Absent 1 · Incidents 1');
    expect(screen.getAllByTestId('print-attendance-status').map((c) => c.textContent)).toEqual(['Present', 'Absent']);
    // The incident is listed and marked against Asha's row.
    const incidents = screen.getByTestId('print-incidents');
    expect(incidents).toHaveTextContent('Mobile phone');
    expect(incidents).toHaveTextContent('Phone found in pocket');
    const ashaRow = screen.getAllByText('Asha').find((el) => el.tagName === 'TD')!.closest('tr')!;
    expect(ashaRow).toHaveTextContent('Mobile phone');
  });

  it('stays a plain seating plan without attendance', () => {
    render(<SeatingPrintSheet session={session} room={room} seats={seats} assignments={[assignment('seat-1', 'R1', 'Asha')]} />);
    expect(screen.getByRole('heading', { name: 'Seating Plan — Room B-107' })).toBeInTheDocument();
    expect(screen.queryByTestId('print-incidents')).not.toBeInTheDocument();
    expect(screen.queryByText('Attendance')).not.toBeInTheDocument();
  });
});
