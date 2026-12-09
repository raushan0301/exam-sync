import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  setMockFaculty,
  setMockExamSessions,
  setMockRooms,
  setMockInvigilators,
  SESSION_TOKENS,
  FACULTY_USER,
  type MockExamSession,
  type MockRoom,
} from './msw/handlers';

const { pushMock } = vi.hoisted(() => ({ pushMock: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
}));

import FacultyInvigilationDutiesPage from '@/app/faculty/invigilation-duties/page';

const NOW = '2026-01-01T00:00:00.000Z';
const FACULTY_ACCESS_TOKEN = 'faculty-access-token';
const FACULTY_REFRESH_TOKEN = 'faculty-refresh-token';
SESSION_TOKENS[FACULTY_ACCESS_TOKEN] = FACULTY_USER;

function signInAsFaculty() {
  setTokens(FACULTY_ACCESS_TOKEN, FACULTY_REFRESH_TOKEN);
}

function makeSession(overrides: Partial<MockExamSession> = {}): MockExamSession {
  return {
    id: 'session-1',
    name: 'Active Session',
    sessionDate: '2026-03-01',
    startTime: '09:00:00',
    endTime: '11:00:00',
    status: 'IN_PROGRESS',
    createdByAdminId: FACULTY_USER.id,
    version: 1,
    quizIds: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeRoom(overrides: Partial<MockRoom> = {}): MockRoom {
  return {
    id: 'room-1',
    building: 'Main Hall',
    floor: 1,
    roomNumber: '101',
    capacity: 30,
    rows: 5,
    columns: 6,
    status: 'ACTIVE',
    accessibilityInfo: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const FACULTY_ROW = { id: 'fac-1', userId: FACULTY_USER.id, name: 'Dr. Test', departmentId: 'dept-1', employeeCode: 'F001', status: 'ACTIVE' as const, createdAt: NOW, updatedAt: NOW };
const duty = (id: string, examSessionId: string) => ({ id, examSessionId, roomId: 'room-1', facultyId: 'fac-1', role: 'LEAD_INVIGILATOR' as const, assignedAt: NOW, createdAt: NOW });

describe('FacultyInvigilationDutiesPage', () => {
  // Only Date is faked (timers stay real for the data fetching): "now" is 15 Feb 2026, 12:00 UTC.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-02-15T12:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('shows the soonest duty large, later ones under Upcoming, and finished ones in History with their status', async () => {
    signInAsFaculty();
    setMockFaculty([FACULTY_ROW]);
    setMockRooms([makeRoom({ roomNumber: 'LT-101' })]);
    setMockExamSessions([
      makeSession({ id: 'session-next', name: 'Next Session', status: 'FINALIZED', sessionDate: '2026-03-01' }),
      makeSession({ id: 'session-later', name: 'Later Session', status: 'FINALIZED', sessionDate: '2026-03-09' }),
      makeSession({ id: 'session-done', name: 'Completed Session', status: 'COMPLETED', sessionDate: '2026-02-01' }),
      makeSession({ id: 'session-cancelled', name: 'Cancelled Session', status: 'CANCELLED', sessionDate: '2026-02-02' }),
    ]);
    setMockInvigilators([duty('inv-1', 'session-later'), duty('inv-2', 'session-next'), duty('inv-3', 'session-done'), duty('inv-4', 'session-cancelled')]);

    renderWithProviders(<FacultyInvigilationDutiesPage />);

    const next = await screen.findByTestId('next-duty');
    expect(next).toHaveTextContent('Next Session');
    expect(within(next).getByTestId('next-duty-room')).toHaveTextContent('LT-101');
    expect(within(next).getByRole('link', { name: /View seating/ })).toHaveAttribute('href', '/faculty/exam-sessions/session-next#section-seating');

    const upcoming = screen.getAllByTestId('duty-group');
    expect(upcoming).toHaveLength(1);
    expect(upcoming[0]).toHaveTextContent('Later Session');

    const history = screen.getAllByTestId('duty-history-row');
    expect(history.map((r) => r.textContent)).toEqual([expect.stringContaining('Cancelled Session'), expect.stringContaining('Completed Session')]);
    expect(within(history[1]).getByRole('link', { name: /View attendance/ })).toHaveAttribute('href', '/faculty/exam-sessions/session-done/attendance');
    expect(within(history[0]).queryByRole('link')).not.toBeInTheDocument();
  });

  it('a running exam is listed under Ongoing with Mark attendance, not as the next duty', async () => {
    signInAsFaculty();
    setMockFaculty([FACULTY_ROW]);
    setMockRooms([makeRoom()]);
    setMockExamSessions([makeSession({ id: 'session-active', name: 'Active Session', status: 'IN_PROGRESS', sessionDate: '2026-02-15' })]);
    setMockInvigilators([duty('inv-1', 'session-active')]);

    renderWithProviders(<FacultyInvigilationDutiesPage />);

    const ongoing = await screen.findByRole('region', { name: 'Ongoing' });
    const row = within(ongoing).getByTestId('duty-group');
    expect(row).toHaveTextContent('Active Session');
    within(row).getByRole('button', { name: /Mark attendance/ }).click();
    expect(pushMock).toHaveBeenCalledWith('/faculty/exam-sessions/session-active/attendance#room-room-1');
    expect(screen.queryByTestId('next-duty')).not.toBeInTheDocument();
    expect(screen.getByTestId('no-next-duty')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'History' })).not.toBeInTheDocument();
  });

  it('puts past duties that were never closed under Ongoing and the next future one in the big card', async () => {
    signInAsFaculty();
    setMockFaculty([FACULTY_ROW]);
    setMockRooms([makeRoom({ roomNumber: 'LT-101' })]);
    setMockExamSessions([
      makeSession({ id: 'session-stale', name: 'Stale Exam', status: 'IN_PROGRESS', sessionDate: '2026-02-04' }),
      makeSession({ id: 'session-unfinalized', name: 'Unfinalized Exam', status: 'READY_FOR_FINALIZATION', sessionDate: '2026-02-05' }),
      makeSession({ id: 'session-future', name: 'Future Exam', status: 'FINALIZED', sessionDate: '2026-02-20' }),
    ]);
    setMockInvigilators([duty('inv-1', 'session-stale'), duty('inv-2', 'session-unfinalized'), duty('inv-3', 'session-future')]);

    renderWithProviders(<FacultyInvigilationDutiesPage />);

    const next = await screen.findByTestId('next-duty');
    expect(next).toHaveTextContent('Future Exam');
    expect(screen.getByTestId('next-duty-countdown')).toHaveTextContent('In 4 days');

    const ongoing = screen.getByRole('region', { name: 'Ongoing' });
    const rows = within(ongoing).getAllByTestId('duty-group');
    // Most recent first, each flagged as ended but not closed.
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Unfinalized Exam'), expect.stringContaining('Stale Exam')]);
    expect(within(ongoing).getAllByTestId('duty-phase').map((b) => b.textContent)).toEqual(['Ended · not closed', 'Ended · not closed']);
    expect(screen.queryByRole('region', { name: 'Upcoming' })).not.toBeInTheDocument();
  });

  it('shows two exam sessions sharing the same room at overlapping times as ONE duty with one attendance button for the running exam', async () => {
    signInAsFaculty();
    setMockFaculty([FACULTY_ROW]);
    setMockRooms([makeRoom()]);
    setMockExamSessions([
      makeSession({ id: 'session-a', name: 'DBMS Session', status: 'FINALIZED', sessionDate: '2026-02-15', startTime: '09:00:00', endTime: '11:00:00' }),
      makeSession({ id: 'session-b', name: 'OS Session', status: 'IN_PROGRESS', sessionDate: '2026-02-15', startTime: '10:00:00', endTime: '12:00:00' }),
    ]);
    setMockInvigilators([duty('inv-a', 'session-a'), duty('inv-b', 'session-b')]);

    renderWithProviders(<FacultyInvigilationDutiesPage />);

    const ongoing = await screen.findByRole('region', { name: 'Ongoing' });
    const rows = within(ongoing).getAllByTestId('duty-group');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('DBMS Session + OS Session');
    expect(rows[0]).toHaveTextContent('Shared room · 2 exams');
    const buttons = within(rows[0]).getAllByRole('button', { name: /Mark attendance/ });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent('Mark attendance · 2 exams');
    buttons[0].click();
    expect(pushMock).toHaveBeenCalledWith('/faculty/exam-sessions/session-b/attendance#room-room-1');
  });

  it('shows the empty state with no duties', async () => {
    signInAsFaculty();
    setMockFaculty([FACULTY_ROW]);
    setMockInvigilators([]);
    renderWithProviders(<FacultyInvigilationDutiesPage />);
    expect(await screen.findByTestId('duties-empty')).toHaveTextContent('No invigilation duties assigned.');
  });
});
