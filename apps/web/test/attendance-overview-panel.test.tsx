import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AttendanceOverviewRow, ExamSessionDetail } from '@/lib/queries/types';

const rows: AttendanceOverviewRow[] = Array.from({ length: 45 }, (_, i) => {
  const n = String(i + 1).padStart(3, '0');
  return {
    id: `att-${n}`,
    status: i % 9 === 0 ? 'ABSENT' : 'PRESENT',
    method: 'SEAT_BASED',
    markedAt: '2026-12-09T04:23:13.000Z',
    locked: false,
    seat: { seatLabel: `S${n}` },
    quizStudentAssignment: { student: { rollNumber: `R${n}`, name: `Student ${n}` }, quiz: { title: 'TEST QUIZ 10' } },
  } as unknown as AttendanceOverviewRow;
});

vi.mock('@/lib/queries/useSessionAttendance', () => ({
  useSessionAttendance: () => ({ data: { items: [...rows].reverse() }, isLoading: false, isError: false, refetch: vi.fn(), isFetching: false }),
}));

import { AttendanceOverviewPanel } from '@/components/exam-session/AttendanceOverviewPanel';

const session = { id: 's1' } as ExamSessionDetail;
const studentCells = () => screen.getAllByText(/^R\d{3} — /).map((el) => el.textContent);

describe('AttendanceOverviewPanel', () => {
  it('shows 20 students per page, by roll number, with next/previous', async () => {
    const user = userEvent.setup();
    render(<AttendanceOverviewPanel session={session} />);

    expect(studentCells()).toHaveLength(20);
    expect(studentCells()[0]).toBe('R001 — Student 001');
    const pager = screen.getByTestId('attendance-overview-pager');
    expect(pager).toHaveTextContent('Showing 1–20 of 45 · page 1 of 3');

    await user.click(within(pager).getByRole('button', { name: 'Next' }));
    expect(studentCells()[0]).toBe('R021 — Student 021');
    await user.click(within(pager).getByRole('button', { name: 'Next' }));
    expect(studentCells()).toHaveLength(5);
    expect(within(pager).getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByTestId('attendance-overview-counts')).toHaveTextContent('Present 40 · Absent 5 · Total 45');
  });

  it('searches every page, not just the one shown', async () => {
    const user = userEvent.setup();
    render(<AttendanceOverviewPanel session={session} />);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await user.type(screen.getByRole('searchbox'), 'Student 042');
    expect(studentCells()).toEqual(['R042 — Student 042']);
    expect(screen.getByTestId('attendance-overview-pager')).toHaveTextContent('Showing 1–1 of 1 matches');

    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), 'nobody');
    expect(screen.getByText('No student matches your search')).toBeInTheDocument();
  });
});
