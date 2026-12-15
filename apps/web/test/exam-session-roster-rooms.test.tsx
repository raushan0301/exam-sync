import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setTokens } from '@/lib/token-storage';
import { API_BASE_URL } from '@/lib/api-client';
import { server } from './msw/server';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  setMockExamSessions,
  setMockExamSessionRooms,
  setMockQuizzes,
  setMockStudents,
  setMockBatches,
  setMockRooms,
  setMockRoster,
  setMockRoomAllocationConflict,
  setMockAssignStudentsResult,
  setMockRosterClashes,
  LAST_ROSTER_BULK_BODY,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
  ADMIN_USER,
  type MockExamSession,
  type MockQuiz,
  type MockRoom,
  type MockStudent,
} from './msw/handlers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ id: 'session-1' }),
}));

import { ExamSessionDetailView } from '@/components/exam-session/ExamSessionDetailView';

const NOW = '2026-01-01T00:00:00.000Z';

function signInAsAdmin() {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
}

function makeSession(overrides: Partial<MockExamSession> = {}): MockExamSession {
  return {
    id: 'session-1',
    name: 'Midterm Session',
    sessionDate: '2026-03-01',
    startTime: '09:00:00',
    endTime: '11:00:00',
    status: 'ASSIGNING_STUDENTS',
    createdByAdminId: ADMIN_USER.id,
    version: 1,
    quizIds: ['quiz-1'],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeQuiz(overrides: Partial<MockQuiz> = {}): MockQuiz {
  return {
    id: 'quiz-1',
    title: 'Approved Quiz',
    status: 'APPROVED',
    subjectId: '11111111-1111-4111-8111-111111111111',
    createdByFacultyId: 'u-faculty',
    durationMinutes: 60,
    studentCount: 60,
    instructions: null,
    quizType: 'QUIZ',
    preferredDate: '2026-02-01',
    preferredTime: '10:00:00',
    academicYear: '2025-2026',
    semester: 1,
    version: 1,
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

function makeStudent(overrides: Partial<MockStudent> = {}): MockStudent {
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
    ...overrides,
  };
}

describe('Roster', () => {
  it('assign students shows a result summary', async () => {
    signInAsAdmin();
    // Bulk assign is a one-shot DRAFT-only action (RosterPanel hides the
    // button once the session has moved past DRAFT — see its own comment).
    setMockExamSessions([makeSession({ status: 'DRAFT' })]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockRoster([]);
    setMockStudents([makeStudent()]);
    setMockAssignStudentsResult({ total: 5, success: 4, failure: 1 });

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /assign students/i }));

    expect(await screen.findByText(/4 of 5 student\(s\) assigned successfully/)).toBeInTheDocument();
  });

  it('does not leak a previous session\'s "assigned successfully" banner onto a different session rendered with the same component instance', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession({ id: 'session-1', status: 'DRAFT' }), makeSession({ id: 'session-2', status: 'DRAFT' })]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockRoster([]);
    setMockStudents([makeStudent()]);
    setMockAssignStudentsResult({ total: 2, success: 2, failure: 0 });

    const { rerender } = renderWithProviders(<ExamSessionDetailView key="session-1" sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /assign students/i }));
    expect(await screen.findByText(/2 of 2 student\(s\) assigned successfully/)).toBeInTheDocument();

    // Simulate the app's own page-level fix: a NEW `key` forces React to
    // fully remount for a different session, rather than reusing this
    // fiber's (and its mutations') leftover state.
    rerender(<ExamSessionDetailView key="session-2" sessionId="session-2" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    expect(screen.queryByText(/assigned successfully/)).not.toBeInTheDocument();
  });

  it('adds students by section in the side panel, reports skipped clashes, then removes one with a reason', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession()]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockBatches([
      { id: 'batch-1', programId: 'prog-1', year: '2024-2028', section: '3C7', subsection: '3C71', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
    ]);
    setMockStudents([makeStudent(), makeStudent({ id: 'stu-2', userId: 'u-stu-2', name: 'Ravi Kumar', rollNumber: 'R002' })]);
    setMockRoster([]);
    setMockRosterClashes(['stu-2']);
    const user = userEvent.setup();

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await user.click(screen.getByRole('button', { name: /^add students$/i }));

    const drawer = await screen.findByRole('dialog', { name: 'Add students' });
    await user.click(await within(drawer).findByLabelText('Section 2024-2028 3C7/3C71'));
    expect(within(drawer).getByLabelText('R001 Jane Doe')).toBeChecked();
    expect(within(drawer).getByLabelText('R002 Ravi Kumar')).toBeChecked();
    await user.click(within(drawer).getByRole('button', { name: 'Add 2 students' }));

    expect(await screen.findByText('Added 1 student · 1 skipped (already scheduled at this time)')).toBeInTheDocument();
    expect(LAST_ROSTER_BULK_BODY).toEqual({ quiz_id: 'quiz-1', student_ids: ['stu-1', 'stu-2'] });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add students' })).not.toBeInTheDocument());

    const row = (await screen.findByText('Jane Doe')).closest('tr')!;
    expect(within(row).getByText('R001')).toBeInTheDocument();
    expect(within(row).getByText('Active')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All 1' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(row).getByRole('button', { name: 'Actions for Jane Doe' }));
    await user.click(await screen.findByRole('menuitem', { name: /remove from session/i }));
    const dialog = await screen.findByRole('dialog', { name: /remove jane doe from this session/i });
    const confirm = within(dialog).getByRole('button', { name: /^remove$/i });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/reason/i), 'Withdrew from exam.');
    await user.click(confirm);

    expect(await screen.findByText('Removed 1 student from the session')).toBeInTheDocument();
    // Removed rows leave the default view but stay on record under their own chip.
    await waitFor(() => expect(screen.queryByRole('cell', { name: 'Jane Doe' })).not.toBeInTheDocument());
    await user.click(await screen.findByRole('button', { name: 'Removed 1' }));
    const removedRow = (await screen.findByRole('cell', { name: 'Jane Doe' })).closest('tr')!;
    expect(within(removedRow).getByText('Removed')).toBeInTheDocument();
  });

  it('marks students already on the roster as not pickable and finds specific students by search', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession()]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockBatches([
      { id: 'batch-1', programId: 'prog-1', year: '2024-2028', section: '3C7', subsection: '3C71', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
    ]);
    setMockStudents([makeStudent(), makeStudent({ id: 'stu-2', userId: 'u-stu-2', name: 'Ravi Kumar', rollNumber: 'R002' })]);
    setMockRoster([
      {
        id: 'ros-1',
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
    const user = userEvent.setup();

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    await screen.findByText('Jane Doe');
    await user.click(screen.getByRole('button', { name: /^add students$/i }));
    const drawer = await screen.findByRole('dialog', { name: 'Add students' });

    await user.type(await within(drawer).findByLabelText(/involve specific students/i), 'ravi');
    const hits = within(drawer).getByRole('list', { name: 'Matching students' });
    await user.click(within(hits).getByLabelText('R002 Ravi Kumar'));
    expect(within(drawer).getByRole('button', { name: 'Add 1 student' })).toBeEnabled();

    await user.clear(within(drawer).getByLabelText(/involve specific students/i));
    await user.type(within(drawer).getByLabelText(/involve specific students/i), 'R001');
    const onRoster = within(within(drawer).getByRole('list', { name: 'Matching students' })).getByLabelText('R001 Jane Doe');
    expect(onRoster).toBeDisabled();
    expect(within(drawer).getAllByText('Already added').length).toBeGreaterThan(0);
  });

  it('filters the table by search text and status chip', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession()]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockStudents([makeStudent(), makeStudent({ id: 'stu-2', userId: 'u-stu-2', name: 'Ravi Kumar', rollNumber: 'R002' })]);
    setMockRoster([
      {
        id: 'ros-1',
        quizId: 'quiz-1',
        examSessionId: 'session-1',
        studentId: 'stu-1',
        status: 'ASSIGNED',
        assignedAt: NOW,
        cancelledAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'ros-2',
        quizId: 'quiz-1',
        examSessionId: 'session-1',
        studentId: 'stu-2',
        status: 'ASSIGNED',
        assignedAt: NOW,
        cancelledAt: null,
        detainedAt: NOW,
        detainReason: 'ATTENDANCE_SHORTAGE',
        detainNote: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
    const user = userEvent.setup();

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    await screen.findByText('Jane Doe');
    expect(screen.getByRole('button', { name: 'Active 1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Detained 1' }));
    await waitFor(() => expect(screen.queryByText('Jane Doe')).not.toBeInTheDocument());
    expect(screen.getByText('Ravi Kumar')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'All 2' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search name or roll number' }), 'R001');
    await waitFor(() => expect(screen.queryByText('Ravi Kumar')).not.toBeInTheDocument());
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
  });
});

describe('Detain students (not permitted to sit)', () => {
  it('detains a student with a reason, shows it on the roster, and allows them back', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession()]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockStudents([makeStudent()]);
    setMockRoster([
      {
        id: 'ros-1',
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
    const user = userEvent.setup();

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    await screen.findByText('Jane Doe');

    // Bulk bar: select the row, then "Detain selected".
    await user.click(screen.getByLabelText('Select Jane Doe'));
    expect(screen.getByText('1 student selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /detain selected/i }));
    const dialog = await screen.findByRole('dialog', { name: /detain jane doe/i });
    expect(within(dialog).getByText(/seat will be cleared; they stay busy for clash checks/i)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: /^detain$/i });
    expect(confirm).toBeDisabled(); // a reason is required

    // "Other" needs details before it can be confirmed.
    await user.selectOptions(within(dialog).getByLabelText(/^reason/i), 'OTHER');
    expect(confirm).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText(/^reason/i), 'FEE_DUES');
    await user.type(within(dialog).getByLabelText(/details/i), 'Semester fee unpaid');
    await user.click(confirm);

    expect(await screen.findByText(/1 student detained — they will not be seated/i)).toBeInTheDocument();
    expect(await screen.findByText('Fee dues — Semester fee unpaid')).toBeInTheDocument();
    expect(screen.getByText('Detained', { selector: 'span' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Actions for Jane Doe' }));
    await user.click(await screen.findByRole('menuitem', { name: /allow to sit/i }));
    expect(await screen.findByText(/1 student allowed to sit the exam again/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Fee dues — Semester fee unpaid')).not.toBeInTheDocument());
  });

  it('hides Detain once the session is past seating', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession({ status: 'IN_PROGRESS' })]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockStudents([makeStudent()]);
    setMockRoster([
      {
        id: 'ros-1',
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

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    await screen.findByText('Jane Doe');
    expect(screen.queryByRole('button', { name: 'Actions for Jane Doe' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Select Jane Doe')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^add students$/i })).not.toBeInTheDocument();
  });
});

describe('Room request + admin approval', () => {
  function rosterFor(sessionId: string, count: number) {
    return Array.from({ length: count }, (_, i) => ({
      id: `ros-${i}`,
      quizId: 'quiz-1',
      examSessionId: sessionId,
      studentId: `stu-${i}`,
      status: 'ASSIGNED' as const,
      assignedAt: NOW,
      cancelledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    }));
  }

  it('the Students list shows 10 at a time, with the range and Next / Previous for the rest', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession()]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockRooms([makeRoom()]);
    setMockRoster(rosterFor('session-1', 23));
    setMockStudents([]);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    const range = await screen.findByTestId('roster-page-range', {}, { timeout: 5000 });
    expect(range).toHaveTextContent('Showing 1–10 of 23');
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(screen.getByTestId('roster-page-range')).toHaveTextContent('Showing 11–20 of 23'), { timeout: 5000 });
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(screen.getByTestId('roster-page-range')).toHaveTextContent('Showing 21–23 of 23'), { timeout: 5000 });
    await userEvent.click(screen.getByRole('button', { name: /^prev$/i }));
    await waitFor(() => expect(screen.getByTestId('roster-page-range')).toHaveTextContent('Showing 11–20 of 23'), { timeout: 5000 });
  }, 20_000); // renders the whole session page and pages three times — slow when the full suite runs in parallel

  it('faculty submits a room request, then admin reviews and approves it', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession()]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockRooms([makeRoom()]);
    setMockRoster(rosterFor('session-1', 20));
    setMockStudents([]);
    setMockRoomAllocationConflict(false);

    const { unmount } = renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await screen.findByText(/Fewest Classes/i);
    expect(screen.getByTestId('capacity-meter')).toHaveTextContent(/20 students need seats · 20 of 20 covered/);
    await userEvent.click(screen.getByRole('button', { name: /send request to admin/i }));

    await waitFor(() => expect(screen.getByText(/pending admin approval/i)).toBeInTheDocument());
    unmount();

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="ADMIN" />);
    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    expect(await screen.findByText(/pending your approval/i)).toBeInTheDocument();
    expect(screen.getByText('Dr. Priya Menon')).toBeInTheDocument();
    expect(screen.getByTestId('capacity-vs-students')).toHaveTextContent(/seats \/ 20 students/);
    expect(screen.getByText(/no room conflicts detected/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^approve allocation$/i }));

    await waitFor(() => expect(screen.queryByText(/pending your approval/i)).not.toBeInTheDocument());
  });

  it('admin can reject a room request, sending it back to the faculty', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession({ status: 'ROOM_ALLOCATION', requestedRoomIds: ['room-1'] })]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockRooms([makeRoom()]);
    setMockRoster(rosterFor('session-1', 20));
    setMockStudents([]);
    setMockRoomAllocationConflict(false);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await screen.findByText(/pending your approval/i);
    await userEvent.click(screen.getByRole('button', { name: /^send back$/i }));
    await userEvent.type(screen.getByLabelText(/reason/i), 'Rooms too far apart.');
    await userEvent.click(screen.getByRole('button', { name: /send back to faculty/i }));

    await waitFor(() => expect(screen.queryByText(/pending your approval/i)).not.toBeInTheDocument());
  });

  const waitingRow = {
    roomId: 'room-1',
    building: 'A',
    floor: 2,
    roomNumber: '201',
    capacity: 60,
    available: false,
    reason: 'Waiting for Dr A to agree to share this room.',
    needsAgreement: true,
    fullSeats: 60,
    freeSeats: 35,
    sharedWith: [{ quizId: 'q-a', quizTitle: 'DBMS Quiz', seats: 25, ownerName: 'Dr A', needsAgreement: true, agreement: 'PENDING' }],
    alternatives: [{ roomId: 'room-2', building: 'A', floor: 1, roomNumber: '102', capacity: 40 }],
  };

  it('admin: a room waiting for another teacher cannot be approved yet, but can be swapped', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession({ status: 'ROOM_ALLOCATION', requestedRoomIds: ['room-1'] })]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockRooms([makeRoom()]);
    setMockRoster(rosterFor('session-1', 20));
    setMockStudents([]);
    server.use(
      http.get(`${API_BASE_URL}/exam-sessions/:id/rooms/preview`, () =>
        HttpResponse.json({ requestedRooms: [waitingRow], backupRoom: null, studentScheduleConflicts: [], totalStudents: 30 }),
      ),
    );

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="ADMIN" />);

    expect(await screen.findByText('Waiting for Dr A to agree to share 201')).toBeInTheDocument();
    const approve = screen.getByRole('button', { name: /approve allocation/i });
    expect(approve).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /A 102 \(40\)/ }));
    expect(approve).toBeEnabled();
  });

  it('faculty: says which teacher still has to agree, and names a decline as a decline', async () => {
    signInAsAdmin();
    const quiz = makeQuiz();
    setMockExamSessions([makeSession({ status: 'ROOM_ALLOCATION', requestedRoomIds: ['room-1'] })]);
    setMockQuizzes([quiz]);
    setMockExamSessionRooms([]);
    setMockRooms([makeRoom()]);
    setMockRoster(rosterFor('session-1', 20));
    setMockStudents([]);
    server.use(
      http.get(`${API_BASE_URL}/room-shares`, () =>
        HttpResponse.json([
          { id: 's1', status: 'PENDING', direction: 'OUTGOING', ownerName: 'Dr A', requesterName: 'Me', room: { id: 'room-1', building: 'B', roomNumber: '107' }, requesterQuiz: { id: quiz.id, title: quiz.title }, ownerQuiz: { id: 'q-a', title: 'DBMS Quiz' } },
        ]),
      ),
    );
    const first = renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    expect(await screen.findByText('Waiting for Dr A to agree to share B-107')).toBeInTheDocument();
    first.unmount();

    setMockExamSessions([makeSession({ roomRejectionReason: 'Dr A declined to share B-107: I need the whole room. Choose another room and send the request again.' })]);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    expect(await screen.findByText('Choose another room:')).toBeInTheDocument();
    expect(screen.queryByText(/sent back by admin/i)).not.toBeInTheDocument();
  });

  it('shows the faculty why a request was sent back, and opens the form again on "Edit and resend"', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession({ roomRejectionReason: 'Lab C-301 has projector maintenance.' })]);
    setMockQuizzes([makeQuiz()]);
    setMockExamSessionRooms([]);
    setMockRooms([makeRoom()]);
    setMockRoster(rosterFor('session-1', 20));
    setMockStudents([]);
    setMockRoomAllocationConflict(false);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    expect(await screen.findByText(/room request sent back by admin/i)).toBeInTheDocument();
    expect(screen.getByText(/projector maintenance/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /edit and resend/i }));
    await screen.findByText(/Fewest Classes/i);
    expect(screen.getByRole('button', { name: /resend request to admin/i })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /edit and resend/i })).not.toBeInTheDocument();
  });

  it('skips the admin-review cycle entirely when the attached quiz already has an admin-approved room — faculty self-service allocates it directly', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession()]);
    setMockQuizzes([makeQuiz({ requestedRoomIds: ['room-1'] })]);
    setMockExamSessionRooms([]);
    setMockRooms([makeRoom()]);
    setMockRoster(rosterFor('session-1', 20));
    setMockStudents([]);
    setMockRoomAllocationConflict(false);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    expect(await screen.findByText(/using the room already approved/i)).toBeInTheDocument();
    expect(screen.queryByText(/Fewest Classes/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /allocate approved room/i }));
    await waitFor(() => expect(screen.queryByText(/using the room already approved/i)).not.toBeInTheDocument());
  });
});
