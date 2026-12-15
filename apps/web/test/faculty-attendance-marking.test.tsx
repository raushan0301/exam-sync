import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './msw/server';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  API_BASE_URL,
  setMockExamSessions,
  setMockExamSessionRooms,
  setMockQuizzes,
  setMockRooms,
  setMockRoomSeats,
  setMockStudents,
  setMockRoster,
  setMockSeatingPlans,
  setMockSeatingAssignments,
  setMockAttendance,
  SESSION_TOKENS,
  FACULTY_USER,
  STUDENT_REFRESH_TOKEN,
  type MockExamSession,
  type MockQuiz,
  type MockRoom,
  type MockRoomSeat,
  type MockStudent,
} from './msw/handlers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ id: 'session-1' }),
}));

import FacultyAttendanceMarkingPage from '@/app/faculty/exam-sessions/[id]/attendance/page';

const NOW = '2026-01-01T00:00:00.000Z';
const FACULTY_ACCESS_TOKEN = 'faculty-attendance-access-token';
SESSION_TOKENS[FACULTY_ACCESS_TOKEN] = FACULTY_USER;

function signInAsFaculty() {
  setTokens(FACULTY_ACCESS_TOKEN, STUDENT_REFRESH_TOKEN);
}

function makeSession(overrides: Partial<MockExamSession> = {}): MockExamSession {
  return {
    id: 'session-1',
    name: 'Midterm Session',
    sessionDate: '2026-03-01',
    startTime: '09:00:00',
    endTime: '11:00:00',
    status: 'IN_PROGRESS',
    createdByAdminId: 'u-admin',
    version: 1,
    quizIds: ['quiz-1'],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeQuiz(): MockQuiz {
  return {
    id: 'quiz-1',
    title: 'Approved Quiz',
    status: 'APPROVED',
    subjectId: '11111111-1111-4111-8111-111111111111',
    createdByFacultyId: FACULTY_USER.id,
    academicYear: '2025-2026',
    semester: 1,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeRoom(): MockRoom {
  return {
    id: 'room-1',
    building: 'Main Hall',
    floor: 1,
    roomNumber: '101',
    capacity: 4,
    rows: 2,
    columns: 2,
    status: 'ACTIVE',
    accessibilityInfo: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeSeats(roomId: string): MockRoomSeat[] {
  const seats: MockRoomSeat[] = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      seats.push({
        id: `seat-${r}-${c}`,
        roomId,
        seatLabel: `${String.fromCharCode(65 + r)}${c + 1}`,
        rowIndex: r,
        colIndex: c,
        isAccessible: false,
        isActive: true,
        createdAt: NOW,
        updatedAt: NOW,
      });
    }
  }
  return seats;
}

function makeStudent(): MockStudent {
  return {
    id: 'stu-1',
    userId: 'u-stu-1',
    name: 'Jane Doe',
    programId: 'prog-1',
    batchId: 'batch-1',
    rollNumber: 'R001',
    status: 'ACTIVE',
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function setUpBaseFixtures(sessionOverrides: Partial<MockExamSession> = {}) {
  signInAsFaculty();
  setMockExamSessions([makeSession(sessionOverrides)]);
  setMockQuizzes([makeQuiz()]);
  const room = makeRoom();
  setMockRooms([room]);
  setMockExamSessionRooms([{ ...room, allocatedCapacity: 4 }]);
  setMockRoomSeats(makeSeats(room.id));
  setMockStudents([makeStudent()]);
  setMockRoster([
    {
      id: 'roster-1',
      quizId: 'quiz-1',
      examSessionId: 'session-1',
      studentId: 'stu-1',
      status: 'ASSIGNED',
      assignedAt: NOW,
      cancelledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
  setMockSeatingPlans([
    {
      id: 'plan-1',
      examSessionId: 'session-1',
      roomId: room.id,
      strategy: 'SEQUENTIAL',
      status: 'FINALIZED',
      softConstraintScore: 0.9,
      violationReport: [],
      version: 1,
      generatedAt: NOW,
      finalizedAt: NOW,
    },
  ]);
  setMockSeatingAssignments([{ id: 'sa-1', seatingPlanId: 'plan-1', studentId: 'stu-1', quizId: 'quiz-1', seatId: 'seat-0-0', createdAt: NOW }]);
  setMockAttendance([]);
}

describe('Faculty attendance marking', () => {
  it('marks everyone Present on open, with a note to mark only the absentees', async () => {
    setUpBaseFixtures();
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    await screen.findByText(/midterm session — attendance/i);
    expect(await screen.findByText(/everyone starts as present — mark only the absentees/i)).toBeInTheDocument();
    expect(await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance present/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('attendance-counts')).toHaveTextContent('Present 1 · Absent 0 · Unmarked 0 / 1'));

    // One tap marks the absentee, no panel involved.
    await userEvent.click(screen.getByLabelText(/row 1 · column 1, jane doe \(r001\), attendance present/i));
    expect(await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance absent/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('attendance-counts')).toHaveTextContent('Present 0 · Absent 1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('loads the seat map for an invigilator who does not own the session (shared room) — never calls the owner-only generate', async () => {
    setUpBaseFixtures();
    let generateCalled = false;
    server.use(
      http.post(`${API_BASE_URL}/exam-sessions/:id/seating/generate`, () => {
        generateCalled = true;
        return HttpResponse.json({ message: 'Not Found' }, { status: 404 });
      }),
    );
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    expect(await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance present/i)).toBeInTheDocument();
    expect(screen.queryByText(/couldn't find a seating plan/i)).not.toBeInTheDocument();
    expect(generateCalled).toBe(false);
  });

  it('updates the seat color/tooltip the instant it is clicked, before the mark request resolves (optimistic, no visible lag)', async () => {
    setUpBaseFixtures();
    setMockAttendance([
      {
        id: 'att-1',
        quizStudentAssignmentId: 'roster-1',
        seatId: 'seat-0-0',
        status: 'PRESENT',
        method: 'SEAT_BASED',
        markedByFacultyId: 'fac-1',
        markedAt: NOW,
        locked: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    await screen.findByText(/midterm session — attendance/i);
    const seatButton = await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance present/i);

    await userEvent.click(seatButton);

    // Synchronous query (no waitFor/findBy) — the optimistic update must
    // already be reflected by the time the click's synchronous state
    // update has flushed, independent of whether the network request
    // backing it has completed yet.
    expect(screen.getByLabelText(/row 1 · column 1, jane doe \(r001\), attendance absent/i)).toBeInTheDocument();
  });

  it('toggles Present -> Absent on a second click of an already-marked, unlocked seat', async () => {
    setUpBaseFixtures();
    setMockAttendance([
      {
        id: 'att-1',
        quizStudentAssignmentId: 'roster-1',
        seatId: 'seat-0-0',
        status: 'PRESENT',
        method: 'SEAT_BASED',
        markedByFacultyId: 'fac-1',
        markedAt: NOW,
        locked: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    await screen.findByText(/midterm session — attendance/i);

    const seatButton = await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance present/i);
    await userEvent.click(seatButton);

    expect(await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance absent/i)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('is blocked with a clear message when the session is not IN_PROGRESS', async () => {
    setUpBaseFixtures({ status: 'READY_FOR_FINALIZATION' });
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    await screen.findByText(/midterm session — attendance/i);
    expect(await screen.findByText(/attendance marking will be available once the session starts/i)).toBeInTheDocument();
  });

  it('re-marking a locked record without a reason shows the 423 and requires one', async () => {
    setUpBaseFixtures();
    setMockAttendance([
      {
        id: 'att-1',
        quizStudentAssignmentId: 'roster-1',
        seatId: 'seat-0-0',
        status: 'PRESENT',
        method: 'SEAT_BASED',
        markedByFacultyId: 'fac-1',
        markedAt: NOW,
        locked: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    await screen.findByText(/midterm session — attendance/i);

    const seatButton = await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance present/i);
    await userEvent.click(seatButton);

    const panel = await screen.findByRole('dialog', { name: /mark attendance for jane doe/i });
    expect(within(panel).getByText(/this record is locked/i)).toBeInTheDocument();

    const absentButton = within(panel).getByRole('button', { name: /^absent$/i });
    expect(absentButton).toBeDisabled();
    expect(within(panel).getByText(/a reason is required to change a locked record/i)).toBeInTheDocument();

    await userEvent.type(within(panel).getByLabelText(/reason for change/i), 'Corrected after review');
    expect(within(panel).getByRole('button', { name: /^absent$/i })).toBeEnabled();
    await userEvent.click(within(panel).getByRole('button', { name: /^absent$/i }));

    await waitFor(() => expect(screen.getByTestId('attendance-counts')).toHaveTextContent('Present 0 · Absent 1'));
  });
});

// `within` is used above but only imported implicitly via testing-library's screen helpers in some setups —
// import explicitly to be safe across testing-library versions.
import { within } from '@testing-library/react';

describe('Attendance marking — list mode, search and the action bar', () => {
  it('list mode: P / A buttons set the status and the save indicator confirms it', async () => {
    setUpBaseFixtures();
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance present/i);
    await userEvent.click(screen.getByRole('button', { name: 'List' }));
    const present = await screen.findByRole('button', { name: 'Present: Jane Doe' });
    expect(present).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Absent: Jane Doe' }));
    expect(screen.getByRole('button', { name: 'Absent: Jane Doe' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByTestId('attendance-counts')).toHaveTextContent('Present 0 · Absent 1'));
    await waitFor(() => expect(screen.getByTestId('save-status')).toHaveTextContent(/saved · \d+s ago/i));
  });

  it('search filters the list by roll number or name', async () => {
    setUpBaseFixtures();
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance present/i);
    await userEvent.click(screen.getByRole('button', { name: 'List' }));
    const search = screen.getByRole('searchbox', { name: /search by roll number or name/i });
    fireEvent.change(search, { target: { value: 'r001' } });
    expect(screen.getAllByTestId('attendance-row')).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'nobody' } });
    expect(screen.getByText('No student matches this search.')).toBeInTheDocument();
  });

  it('offers "Mark all unmarked as Present" only while someone is unmarked, behind a confirmation', async () => {
    setUpBaseFixtures();
    // The automatic fill on open fails, leaving the student unmarked (later calls fall through to the normal mock).
    let failAutoFill = true;
    let failedCalls = 0;
    server.use(
      http.post(`${API_BASE_URL}/exam-sessions/:id/rooms/:roomId/attendance/mark-all-present`, () => {
        if (!failAutoFill) return undefined;
        failedCalls++;
        return HttpResponse.json({ message: 'Attendance service unavailable.' }, { status: 422 });
      }),
    );
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    expect(await screen.findByLabelText(/row 1 · column 1, jane doe \(r001\), attendance not yet marked/i)).toBeInTheDocument();
    expect(await screen.findByText(/couldn't mark everyone present/i)).toBeInTheDocument();
    // Tried once on open — a failure must not make it retry in a loop.
    expect(failedCalls).toBe(1);
    failAutoFill = false;
    await userEvent.click(await screen.findByRole('button', { name: /mark all unmarked as present \(1\)/i }));
    const dialog = await screen.findByRole('dialog', { name: /mark all unmarked as present/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /mark present/i }));

    await waitFor(() => expect(screen.getByTestId('attendance-counts')).toHaveTextContent('Present 1 · Absent 0 · Unmarked 0 / 1'));
    expect(screen.queryByRole('button', { name: /mark all unmarked as present/i })).not.toBeInTheDocument();
  });
});
