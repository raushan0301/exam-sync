import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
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
  setMockFaculty,
  setMockInvigilators,
  SESSION_TOKENS,
  FACULTY_USER,
  STUDENT_REFRESH_TOKEN,
  type MockExamSession,
  type MockRoomSeat,
} from './msw/handlers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ id: 'session-ml' }),
}));

import FacultyAttendanceMarkingPage from '@/app/faculty/exam-sessions/[id]/attendance/page';

const NOW = '2026-01-01T00:00:00.000Z';
const TOKEN = 'shared-room-attendance-token';
SESSION_TOKENS[TOKEN] = FACULTY_USER;

function session(id: string, name: string, quizId: string, overrides: Partial<MockExamSession> = {}): MockExamSession {
  return {
    id,
    name,
    sessionDate: '2026-12-04',
    startTime: '17:10:00',
    endTime: '17:20:00',
    status: 'IN_PROGRESS',
    createdByAdminId: 'u-admin',
    version: 1,
    quizIds: [quizId],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function setUp(otherOverrides: Partial<MockExamSession> = {}) {
  setTokens(TOKEN, STUDENT_REFRESH_TOKEN);
  setMockExamSessions([session('session-ml', 'ML Exam', 'quiz-ml'), session('session-dms', 'DMS Exam', 'quiz-dms', otherOverrides)]);
  setMockQuizzes([
    {
      id: 'quiz-ml',
      title: 'ML Sessional',
      status: 'APPROVED',
      subjectId: 's-ml',
      createdByFacultyId: 'u-other',
      academicYear: '2026-2027',
      semester: 1,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'quiz-dms',
      title: 'DMS Sessional',
      status: 'APPROVED',
      subjectId: 's-dms',
      createdByFacultyId: FACULTY_USER.id,
      academicYear: '2026-2027',
      semester: 1,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
  const room = {
    id: 'room-1',
    building: 'LT',
    floor: 0,
    roomNumber: '102',
    capacity: 4,
    rows: 1,
    columns: 4,
    status: 'ACTIVE' as const,
    accessibilityInfo: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
  setMockRooms([room]);
  setMockExamSessionRooms([{ ...room, allocatedCapacity: 4 }]);
  setMockRoomSeats(
    Array.from({ length: 4 }, (_, c): MockRoomSeat => ({
      id: `seat-${c}`,
      roomId: 'room-1',
      seatLabel: `A${c + 1}`,
      rowIndex: 0,
      colIndex: c,
      isAccessible: false,
      isActive: true,
      createdAt: NOW,
      updatedAt: NOW,
    })),
  );
  setMockStudents([
    {
      id: 'stu-ml',
      userId: 'u-ml',
      name: 'Asha ML',
      programId: 'p',
      batchId: 'b',
      rollNumber: 'R-ML',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'stu-dms',
      userId: 'u-dms',
      name: 'Dev DMS',
      programId: 'p',
      batchId: 'b',
      rollNumber: 'R-DMS',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
  setMockRoster([
    {
      id: 'qsa-ml',
      quizId: 'quiz-ml',
      examSessionId: 'session-ml',
      studentId: 'stu-ml',
      status: 'ASSIGNED',
      assignedAt: NOW,
      cancelledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'qsa-dms',
      quizId: 'quiz-dms',
      examSessionId: 'session-dms',
      studentId: 'stu-dms',
      status: 'ASSIGNED',
      assignedAt: NOW,
      cancelledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
  setMockSeatingPlans([
    {
      id: 'plan-ml',
      examSessionId: 'session-ml',
      roomId: 'room-1',
      strategy: 'SEQUENTIAL',
      status: 'FINALIZED',
      softConstraintScore: 1,
      violationReport: [],
      version: 1,
      generatedAt: NOW,
      finalizedAt: NOW,
    },
    {
      id: 'plan-dms',
      examSessionId: 'session-dms',
      roomId: 'room-1',
      strategy: 'SEQUENTIAL',
      status: 'FINALIZED',
      softConstraintScore: 1,
      violationReport: [],
      version: 1,
      generatedAt: NOW,
      finalizedAt: NOW,
    },
  ]);
  setMockSeatingAssignments([
    { id: 'sa-ml', seatingPlanId: 'plan-ml', studentId: 'stu-ml', quizId: 'quiz-ml', seatId: 'seat-0', createdAt: NOW },
    { id: 'sa-dms', seatingPlanId: 'plan-dms', studentId: 'stu-dms', quizId: 'quiz-dms', seatId: 'seat-1', createdAt: NOW },
  ]);
  setMockAttendance([]);
  setMockFaculty([
    { id: 'fac-1', userId: FACULTY_USER.id, name: 'Dr. J', departmentId: 'd', employeeCode: 'F1', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
  ]);
  // One invigilator, on duty in the shared room for both exams.
  setMockInvigilators([
    { id: 'inv-ml', examSessionId: 'session-ml', roomId: 'room-1', facultyId: 'fac-1', role: 'LEAD_INVIGILATOR', assignedAt: NOW, createdAt: NOW },
    { id: 'inv-dms', examSessionId: 'session-dms', roomId: 'room-1', facultyId: 'fac-1', role: 'LEAD_INVIGILATOR', assignedAt: NOW, createdAt: NOW },
  ]);
}

describe('Attendance in a shared room', () => {
  it('shows both exams in one grid, fills everyone Present for each, and marks a seat against its own exam', async () => {
    setUp();
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    expect(await screen.findByText('Shared room — every exam in one grid')).toBeInTheDocument();
    // Both exams' students, both filled in as Present.
    expect(await screen.findByLabelText(/row 1 · column 1, asha ml \(r-ml\), attendance present/i)).toBeInTheDocument();
    expect(await screen.findByLabelText(/row 1 · column 2, dev dms \(r-dms\), attendance present/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('attendance-counts')).toHaveTextContent('Present 2 · Absent 0 · Unmarked 0 / 2'));
    const byExam = screen.getByTestId('attendance-counts-by-exam');
    expect(within(byExam).getByText('ML Exam: Present 1 · Absent 0 · Unmarked 0 / 1')).toBeInTheDocument();
    expect(within(byExam).getByText('DMS Exam: Present 1 · Absent 0 · Unmarked 0 / 1')).toBeInTheDocument();

    // Marking the DMS student absent updates the DMS exam's attendance (its own count changes), not the ML exam's.
    await userEvent.click(screen.getByLabelText(/row 1 · column 2, dev dms \(r-dms\), attendance present/i));
    expect(await screen.findByLabelText(/row 1 · column 2, dev dms \(r-dms\), attendance absent/i)).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByTestId('attendance-counts-by-exam')).getByText('DMS Exam: Present 0 · Absent 1 · Unmarked 0 / 1'),
      ).toBeInTheDocument(),
    );
  });

  it('keeps a single-exam grid when the other exam in the room is not running', async () => {
    setUp({ status: 'COMPLETED' });
    renderWithProviders(<FacultyAttendanceMarkingPage />);

    expect(await screen.findByLabelText(/row 1 · column 1, asha ml \(r-ml\), attendance present/i)).toBeInTheDocument();
    expect(screen.queryByText('Shared room — every exam in one grid')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/dev dms/i)).not.toBeInTheDocument();
  });
});
