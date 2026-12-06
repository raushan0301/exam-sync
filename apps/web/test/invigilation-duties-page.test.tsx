import { describe, expect, it, vi } from 'vitest';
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

  it('a running exam offers Mark attendance for that room', async () => {
    signInAsFaculty();
    setMockFaculty([FACULTY_ROW]);
    setMockRooms([makeRoom()]);
    setMockExamSessions([makeSession({ id: 'session-active', name: 'Active Session', status: 'IN_PROGRESS' })]);
    setMockInvigilators([duty('inv-1', 'session-active')]);

    renderWithProviders(<FacultyInvigilationDutiesPage />);

    const next = await screen.findByTestId('next-duty');
    expect(within(next).getByRole('link', { name: /Mark attendance/ })).toHaveAttribute('href', '/faculty/exam-sessions/session-active/attendance#room-room-1');
    expect(screen.queryByRole('region', { name: 'History' })).not.toBeInTheDocument();
  });

  it('shows two exam sessions sharing the same room at overlapping times as ONE duty with one attendance button for the running exam', async () => {
    signInAsFaculty();
    setMockFaculty([FACULTY_ROW]);
    setMockRooms([makeRoom()]);
    setMockExamSessions([
      makeSession({ id: 'session-a', name: 'DBMS Session', status: 'FINALIZED', startTime: '09:00:00', endTime: '11:00:00' }),
      makeSession({ id: 'session-b', name: 'OS Session', status: 'IN_PROGRESS', startTime: '10:00:00', endTime: '12:00:00' }),
    ]);
    setMockInvigilators([duty('inv-a', 'session-a'), duty('inv-b', 'session-b')]);

    renderWithProviders(<FacultyInvigilationDutiesPage />);

    const next = await screen.findByTestId('next-duty');
    expect(next).toHaveTextContent('DBMS Session + OS Session');
    expect(next).toHaveTextContent('Shared room · 2 exams');
    const links = within(next).getAllByRole('link', { name: /Mark attendance/ });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent('Mark attendance · 2 exams');
    expect(links[0]).toHaveAttribute('href', '/faculty/exam-sessions/session-b/attendance#room-room-1');
  });

  it('shows the empty state with no duties', async () => {
    signInAsFaculty();
    setMockFaculty([FACULTY_ROW]);
    setMockInvigilators([]);
    renderWithProviders(<FacultyInvigilationDutiesPage />);
    expect(await screen.findByTestId('duties-empty')).toHaveTextContent('No invigilation duties assigned.');
  });
});
