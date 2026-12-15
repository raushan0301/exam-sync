import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './msw/server';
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
  setMockFaculty,
  setMockInvigilators,
  setMockInvigilatorOverlapConflict,
  setMockInvigilatorBusy,
  setMockSeatingPlans,
  setMockSeatingAssignments,
  setMockAttendance,
  setMockExamSessionLive,
  API_BASE_URL,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
  ADMIN_USER,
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
    status: 'READY_FOR_FINALIZATION',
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
    capacity: 4,
    rows: 2,
    columns: 2,
    status: 'ACTIVE',
    accessibilityInfo: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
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

function setUpBaseFixtures(sessionOverrides: Partial<MockExamSession> = {}) {
  signInAsAdmin();
  setMockExamSessions([makeSession(sessionOverrides)]);
  setMockQuizzes([makeQuiz()]);
  const room = makeRoom();
  setMockRooms([room]);
  setMockExamSessionRooms([{ ...room, allocatedCapacity: 4 }]);
  setMockRoomSeats(makeSeats(room.id));
  setMockStudents([makeStudent()]);
  setMockFaculty([
    {
      id: 'fac-1',
      userId: 'u-faculty',
      name: 'Dr. Smith',
      departmentId: 'dept-1',
      employeeCode: 'F001',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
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
  setMockInvigilators([]);
  setMockInvigilatorOverlapConflict(false);
  setMockSeatingPlans([]);
  setMockSeatingAssignments([]);
  setMockAttendance([]);
}

/** The Invigilators section — the allocated-rooms card in Rooms also names each room's invigilator. */
const invigilatorSection = () => within(document.getElementById('section-invigilators')!);
/** Waits for the detail page to render, then the Invigilators section. */
async function findInvigilatorSection() {
  await waitFor(() => expect(document.getElementById('section-invigilators')).not.toBeNull());
  return invigilatorSection();
}

describe('Invigilators table and faculty picker', () => {
  const otherFaculty = (id: string, name: string, code: string) => ({
    id,
    userId: `u-${id}`,
    name,
    departmentId: 'dept-1',
    employeeCode: code,
    status: 'ACTIVE' as const,
    createdAt: NOW,
    updatedAt: NOW,
  });

  it('shows room coverage, and lists busy faculty as not pickable with the reason', async () => {
    setUpBaseFixtures();
    setMockFaculty([otherFaculty('fac-1', 'Dr. Smith', 'F001'), otherFaculty('fac-2', 'Prof. Iyer', 'F002')]);
    setMockInvigilatorBusy({ 'fac-2': [{ examSessionName: 'OS Mid-Term', roomId: 'room-x', roomLabel: 'B-9' }] });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    const section = await findInvigilatorSection();
    expect(await section.findByTestId('invigilator-coverage')).toHaveTextContent('0 / 1 rooms covered');
    expect(section.getByText(/1 room unassigned/i)).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: /^assign invigilator to/i }));
    const dialog = await screen.findByRole('dialog', { name: /assign invigilator/i });
    expect(within(dialog).getByLabelText(/room/i)).toHaveValue('room-1');
    expect(await within(dialog).findByRole('radio', { name: /prof\. iyer/i })).toBeDisabled();
    expect(within(dialog).getByText(/busy — os mid-term \(b-9\)/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /dr\. smith/i })).toBeEnabled();
    expect(within(dialog).getByText(/1 free at this time/i)).toBeInTheDocument();
  });

  it('auto-fills empty rooms with free faculty in the bulk dialog', async () => {
    setUpBaseFixtures();
    setMockFaculty([otherFaculty('fac-2', 'Prof. Iyer', 'F002'), otherFaculty('fac-1', 'Dr. Smith', 'F001')]);
    setMockInvigilatorBusy({ 'fac-2': [{ examSessionName: 'OS Mid-Term', roomId: 'room-x', roomLabel: 'B-9' }] });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /bulk assign/i }));
    const dialog = await screen.findByRole('dialog', { name: /bulk assign invigilators/i });
    // Wait for the faculty list to load (open the picker, see the option, close it again).
    await userEvent.click(within(dialog).getByRole('button', { name: 'Faculty for Room 101' }));
    await within(dialog).findByRole('option', { name: /dr\. smith/i });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Faculty for Room 101' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /auto-fill free faculty/i }));

    expect(within(dialog).getByRole('button', { name: 'Faculty for Room 101' })).toHaveTextContent(/dr\. smith \(F001\)/i);
    expect(within(dialog).getByRole('status')).toHaveTextContent(/1 room filled/i);
    expect(within(dialog).getByRole('button', { name: /assign all \(1\)/i })).toBeEnabled();
  });

  it('the faculty picker can be searched, and a busy faculty is shown but not pickable', async () => {
    setUpBaseFixtures();
    setMockFaculty([otherFaculty('fac-2', 'Prof. Iyer', 'F002'), otherFaculty('fac-1', 'Dr. Smith', 'F001')]);
    setMockInvigilatorBusy({ 'fac-2': [{ examSessionName: 'OS Mid-Term', roomId: 'room-x', roomLabel: 'B-9' }] });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /bulk assign/i }));
    const dialog = await screen.findByRole('dialog', { name: /bulk assign invigilators/i });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Faculty for Room 101' }));
    expect(await within(dialog).findByRole('option', { name: /prof\. iyer/i })).toBeDisabled();
    await userEvent.type(within(dialog).getByPlaceholderText(/search name, employee code/i), 'F001');
    expect(within(dialog).queryByRole('option', { name: /prof\. iyer/i })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('option', { name: /dr\. smith/i }));
    expect(within(dialog).getByRole('button', { name: 'Faculty for Room 101' })).toHaveTextContent(/dr\. smith/i);
  });

  it('shows the invigilator with role and notification status', async () => {
    setUpBaseFixtures();
    setMockInvigilators([
      { id: 'inv-1', examSessionId: 'session-1', roomId: 'room-1', facultyId: 'fac-1', role: 'LEAD_INVIGILATOR', assignedAt: NOW, createdAt: NOW },
    ]);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    const section = await findInvigilatorSection();
    const row = (await section.findByText(/dr\. smith/i)).closest('li')!;
    expect(within(row).getByText('Lead')).toBeInTheDocument();
    expect(within(row).getByText('Notified')).toBeInTheDocument();
    expect(section.getByTestId('invigilator-coverage')).toHaveTextContent('1 / 1 rooms covered');
  });
});

describe('Bulk invigilator assignment — all rooms in one request, all or nothing', () => {
  async function openBulkAndPick() {
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);
    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /bulk assign/i }));
    const dialog = await screen.findByRole('dialog', { name: /bulk assign invigilators/i });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Faculty for Room 101' }));
    await userEvent.click(await within(dialog).findByRole('option', { name: /dr\. smith/i }));
    return dialog;
  }

  it('sends every room in ONE request and closes on success', async () => {
    setUpBaseFixtures();
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API_BASE_URL}/exam-sessions/:id/invigilators/bulk`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json([]);
      }),
    );

    const dialog = await openBulkAndPick();
    await userEvent.click(within(dialog).getByRole('button', { name: /assign all \(1\)/i }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: /bulk assign invigilators/i })).not.toBeInTheDocument());
    expect(bodies).toEqual([{ assignments: [{ room_id: 'room-1', faculty_id: 'fac-1', role: 'LEAD_INVIGILATOR' }] }]);
  });

  it('keeps the dialog open and names the room when the server refuses (nothing was assigned)', async () => {
    setUpBaseFixtures();
    server.use(
      http.post(`${API_BASE_URL}/exam-sessions/:id/invigilators/bulk`, () =>
        HttpResponse.json(
          { message: 'Room Main Hall-101: This faculty is already invigilating an overlapping session (BR-031). Nothing was assigned.' },
          { status: 409 },
        ),
      ),
    );

    const dialog = await openBulkAndPick();
    await userEvent.click(within(dialog).getByRole('button', { name: /assign all \(1\)/i }));

    expect(await within(dialog).findByText(/Room Main Hall-101: .* Nothing was assigned\./)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: /bulk assign invigilators/i })).toBeInTheDocument();
  });
});

describe('Invigilator assignment', () => {
  it('lists the rooms still missing an invigilator as what blocks Start Exam Session', async () => {
    setUpBaseFixtures({ status: 'SEATING_GENERATION' });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    const blockers = await screen.findByTestId('start-blockers');
    expect(within(blockers).getByText(/Assign an invigilator to .*101/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /start exam session/i })).not.toBeInTheDocument();
  });

  it('shows the invigilator another exam chose for a shared room, and lets this exam add another', async () => {
    setUpBaseFixtures();
    server.use(
      http.get(`${API_BASE_URL}/exam-sessions/:id/invigilators`, () =>
        HttpResponse.json({
          items: [
            {
              id: 'inv-shared',
              examSessionId: 'session-1',
              roomId: 'room-1',
              facultyId: 'fac-1',
              facultyName: 'Dr. Smith', // the API sends the name with each duty row
              role: 'LEAD_INVIGILATOR',
              assignedAt: '2026-01-01T00:00:00.000Z',
              createdAt: '2026-01-01T00:00:00.000Z',
              sharedWith: ['DMS Sessional 1 — Exam'],
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    const room = await screen.findByTestId('invigilator-room-room-1');
    expect(await within(room).findByText(/dr\. smith/i)).toBeInTheDocument();
    expect(within(room).getByText('Shared with DMS Sessional 1 — Exam')).toBeInTheDocument();
    expect(within(room).getByText('Also covers DMS Sessional 1 — Exam')).toBeInTheDocument();

    await userEvent.click(within(room).getByRole('button', { name: 'Add another' }));
    const dialog = await screen.findByRole('dialog', { name: /assign invigilator/i });
    expect(within(dialog).getByLabelText(/room/i)).toHaveValue('room-1');
    expect(within(dialog).getByLabelText(/role/i)).toHaveValue('ASSISTANT_INVIGILATOR');
  });

  it('assigns an invigilator successfully', async () => {
    setUpBaseFixtures();
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(await screen.findByRole('button', { name: /^assign invigilator to/i }));

    const dialog = await screen.findByRole('dialog', { name: /assign invigilator/i });
    // The faculty search box sits above the faculty list.
    expect(within(dialog).getByLabelText(/^search faculty$/i)).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText(/room/i), 'room-1');
    await userEvent.click(await within(dialog).findByRole('radio', { name: /dr\. smith/i }));
    await userEvent.selectOptions(within(dialog).getByLabelText(/role/i), 'LEAD_INVIGILATOR');
    await userEvent.click(within(dialog).getByRole('button', { name: /^assign$/i }));

    expect(await (await findInvigilatorSection()).findByText(/dr\. smith/i)).toBeInTheDocument();
  });

  it('removes an invigilator assignment so it can be re-assigned correctly', async () => {
    setUpBaseFixtures();
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(await screen.findByRole('button', { name: /^assign invigilator to/i }));
    const dialog = await screen.findByRole('dialog', { name: /assign invigilator/i });
    await userEvent.selectOptions(within(dialog).getByLabelText(/room/i), 'room-1');
    await userEvent.click(await within(dialog).findByRole('radio', { name: /dr\. smith/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^assign$/i }));
    const invigilatorRow = (await (await findInvigilatorSection()).findByText(/dr\. smith/i)).closest('li')!;

    await userEvent.click(within(invigilatorRow).getByRole('button', { name: /remove/i }));
    const confirmDialog = await screen.findByRole('dialog', { name: /remove invigilator/i });
    await userEvent.click(within(confirmDialog).getByRole('button', { name: /^remove$/i }));

    await waitFor(() => expect(invigilatorSection().queryByText(/dr\. smith/i)).not.toBeInTheDocument());
    expect(await screen.findByText(/no invigilators assigned yet/i)).toBeInTheDocument();
  });

  it('shows why a removal was refused, outside the closed dialog, and keeps the invigilator listed', async () => {
    setUpBaseFixtures({ status: 'IN_PROGRESS' });
    setMockInvigilators([
      {
        id: 'inv-1',
        examSessionId: 'session-1',
        roomId: 'room-1',
        facultyId: 'fac-1',
        facultyName: 'Dr. Smith',
        role: 'LEAD_INVIGILATOR',
        assignedAt: NOW,
        createdAt: NOW,
      },
    ]);
    server.use(
      http.delete(`${API_BASE_URL}/exam-sessions/:id/invigilators/:invigilatorId`, () =>
        HttpResponse.json(
          {
            statusCode: 409,
            message:
              'This is the only invigilator for Room Main Hall-101 in "Midterm Session", which is already in progress. Assign another invigilator to this room first, then remove this one.',
          },
          { status: 409 },
        ),
      ),
    );
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    const row = (await (await findInvigilatorSection()).findByText(/dr\. smith/i)).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: /remove/i }));
    const confirm = await screen.findByRole('dialog', { name: /remove invigilator/i });
    await userEvent.click(within(confirm).getByRole('button', { name: /^remove$/i }));

    expect(await screen.findByText(/Assign another invigilator to this room first/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /remove invigilator/i })).not.toBeInTheDocument();
    expect(invigilatorSection().getByText(/dr\. smith/i)).toBeInTheDocument();
  });

  it('has no Remove button once the session is completed', async () => {
    setUpBaseFixtures({ status: 'COMPLETED' });
    setMockInvigilators([
      {
        id: 'inv-1',
        examSessionId: 'session-1',
        roomId: 'room-1',
        facultyId: 'fac-1',
        facultyName: 'Dr. Smith',
        role: 'LEAD_INVIGILATOR',
        assignedAt: NOW,
        createdAt: NOW,
      },
    ]);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    const row = (await (await findInvigilatorSection()).findByText(/dr\. smith/i)).closest('li')!;
    expect(within(row).queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
  });

  it('shows the BR-031 overlap 409 clearly', async () => {
    setUpBaseFixtures();
    setMockInvigilatorOverlapConflict(true);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(await screen.findByRole('button', { name: /^assign invigilator to/i }));
    const dialog = await screen.findByRole('dialog', { name: /assign invigilator/i });
    await userEvent.selectOptions(within(dialog).getByLabelText(/room/i), 'room-1');
    await userEvent.click(await within(dialog).findByRole('radio', { name: /dr\. smith/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^assign$/i }));

    expect(await screen.findByText(/already invigilating an overlapping session/i)).toBeInTheDocument();
  });
});

// `POST .../start` and `.../complete` are UNCHANGED by the faculty-
// lifecycle-ownership change — they remain `@Roles(ROLE.ADMIN)` on the
// backend (attendance.controller.ts; not in that change's own enumerated
// endpoint list), so `ExamSessionDetailView` only shows these two buttons
// for `role="ADMIN"` (see that component's own comment). Every render in
// this describe block passes it explicitly for that reason.
describe('Exam session lifecycle (FACULTY-only start/complete — fixed from a stale ADMIN-only gap left behind by the faculty-lifecycle-ownership change)', () => {
  it('starts the session from READY_FOR_FINALIZATION when every room has a finalized plan', async () => {
    setUpBaseFixtures();
    setMockSeatingPlans([
      {
        id: 'plan-1',
        examSessionId: 'session-1',
        roomId: 'room-1',
        strategy: 'SEQUENTIAL',
        status: 'FINALIZED',
        softConstraintScore: 0.9,
        violationReport: [],
        version: 1,
        generatedAt: NOW,
        finalizedAt: NOW,
      },
    ]);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /start exam session/i }));
    const dialog = await screen.findByRole('dialog', { name: /start exam session/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /^start$/i }));

    await waitFor(() => expect(screen.getAllByText('In Progress').length).toBeGreaterThan(0));
  });

  it('keeps Start disabled until 30 minutes before the scheduled start, and says when it opens', async () => {
    setUpBaseFixtures({ status: 'READY_FOR_FINALIZATION', sessionDate: '2099-01-10', startTime: '17:10:00' });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    expect(screen.getByRole('button', { name: /start exam session/i })).toBeDisabled();
    expect(screen.getByTestId('start-opens-at')).toHaveTextContent('Can be started from 4:40 PM on 2099-01-10');
  });

  it('completes the session from IN_PROGRESS', async () => {
    setUpBaseFixtures({ status: 'IN_PROGRESS' });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /complete exam session/i }));
    const dialog = await screen.findByRole('dialog', { name: /complete exam session/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /^complete$/i }));

    await waitFor(() => expect(screen.getAllByText('Completed').length).toBeGreaterThan(0));
  });

  it('does not show Start/Complete actions in DRAFT', async () => {
    setUpBaseFixtures({ status: 'DRAFT' });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    expect(screen.queryByRole('button', { name: /start exam session/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /complete exam session/i })).not.toBeInTheDocument();
  });

  it('never shows Start/Complete for ADMIN, even in a status where FACULTY would see them (ADMIN is read-only for the whole lifecycle)', async () => {
    setUpBaseFixtures({ status: 'IN_PROGRESS' });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    expect(screen.queryByRole('button', { name: /complete exam session/i })).not.toBeInTheDocument();
  });
});

describe('Attendance overview (admin)', () => {
  it('loads the attendance overview table', async () => {
    setUpBaseFixtures({ status: 'IN_PROGRESS' });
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
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    expect(await screen.findByText('Present')).toBeInTheDocument();
  });

  it('shows an empty state when nothing has been marked yet', async () => {
    setUpBaseFixtures({ status: 'IN_PROGRESS' });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    expect(await screen.findByText(/no attendance recorded yet/i)).toBeInTheDocument();
  });
});

describe('Exam day live panel', () => {
  const LIVE = {
    totals: { seated: 45, present: 38, absent: 2, late: 1, other: 0, unmarked: 4 },
    lifecycle: [] as { status: string; at: string; actorName: string }[],
    incidentTotals: { total: 1, open: 1, bySeverity: { LOW: 0, MEDIUM: 0, HIGH: 1, CRITICAL: 0 } },
    rooms: [
      {
        roomId: 'room-1',
        roomNumber: 'LT-101',
        building: 'Main',
        floor: 1,
        seated: 45,
        present: 38,
        absent: 2,
        late: 1,
        other: 0,
        unmarked: 4,
        invigilators: [
          { name: 'Dr. Priya Menon', role: 'LEAD_INVIGILATOR' },
          { name: 'Prof. Iyer', role: 'ASSISTANT_INVIGILATOR' },
        ],
        mine: true,
        incidents: { total: 1, open: 1, highestOpenSeverity: 'HIGH' },
      },
    ],
    incidents: [
      {
        id: 'inc-1',
        type: 'UNAUTHORIZED_MATERIAL',
        severity: 'HIGH',
        status: 'OPEN',
        studentLabel: 'CS24-041',
        roomNumber: 'LT-101',
        seatLabel: 'C1',
        reportedBy: 'Dr. Priya Menon',
        createdAt: '2026-01-01T05:04:00.000Z',
      },
    ],
  };

  it('shows totals, a card per room with its attendance line and incident chip, and the incident feed', async () => {
    setUpBaseFixtures({ status: 'IN_PROGRESS' });
    setMockExamSessionLive(LIVE);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="FACULTY" />);

    const panel = await screen.findByRole('region', { name: 'Exam day' });
    expect(within(panel).getByTestId('exam-countdown')).toBeInTheDocument();
    const totals = await within(panel).findByTestId('attendance-totals');
    expect(totals).toHaveTextContent(/Present\s*38/);
    expect(totals).toHaveTextContent(/Unmarked\s*4 \/ 45/);

    const room = within(panel).getByTestId('live-room-room-1');
    expect(within(room).getByText('LT-101')).toBeInTheDocument();
    expect(room).toHaveTextContent('Dr. Priya Menon +1');
    expect(within(room).getByTestId('room-attendance-line')).toHaveTextContent('Present 38 · Absent 2 · Late 1 · Unmarked 4 / 45');
    expect(within(room).getByTestId('room-incidents')).toHaveTextContent('1 open incident');
    expect(within(room).getByRole('link', { name: /open room lt-101/i })).toHaveAttribute(
      'href',
      '/faculty/exam-sessions/session-1/attendance#room-room-1',
    );

    const feed = within(panel).getByRole('region', { name: 'Live incident feed' });
    expect(feed).toHaveTextContent('High · Unauthorized Material');
    expect(feed).toHaveTextContent('CS24-041 · Room LT-101 · Row 3 · Column 1');
    expect(feed).toHaveTextContent('Reported by Dr. Priya Menon');
    expect(within(feed).getByRole('link', { name: /report incident/i })).toBeInTheDocument();
  });

  it('ADMIN: read-only — no Open room, Report incident or Complete', async () => {
    setUpBaseFixtures({ status: 'IN_PROGRESS' });
    setMockExamSessionLive({ ...LIVE, rooms: LIVE.rooms.map((r) => ({ ...r, mine: false })) });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="ADMIN" />);

    const panel = await screen.findByRole('region', { name: 'Exam day' });
    await within(panel).findByTestId('live-room-room-1');
    expect(within(panel).queryByRole('link', { name: /open room/i })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('link', { name: /report incident/i })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /complete exam session/i })).not.toBeInTheDocument();
  });

  it('before the start: shows the pre-start checklist instead of totals', async () => {
    setUpBaseFixtures({ status: 'READY_FOR_FINALIZATION' });
    setMockExamSessionLive({
      ...LIVE,
      totals: { ...LIVE.totals, present: 0, absent: 0, late: 0, unmarked: 45 },
      rooms: LIVE.rooms.map((r) => ({
        ...r,
        present: 0,
        absent: 0,
        late: 0,
        unmarked: 45,
        incidents: { total: 0, open: 0, highestOpenSeverity: null },
      })),
      incidents: [],
    });
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="FACULTY" />);

    const panel = await screen.findByRole('region', { name: 'Exam day' });
    const checklist = await within(panel).findByTestId('pre-start-checklist');
    expect(checklist).toHaveTextContent('Seating finalized in every room (45 students seated)');
    expect(checklist).toHaveTextContent('An invigilator assigned to every room');
    expect(within(panel).queryByTestId('attendance-totals')).not.toBeInTheDocument();
    expect(within(panel).getByTestId('room-attendance-line')).toHaveTextContent('45 seated');
    expect(within(panel).getByRole('button', { name: /start exam session/i })).toBeInTheDocument();
    expect(screen.queryByTestId('next-step')).not.toBeInTheDocument();
  });
});

describe('Completed session summary', () => {
  const room = {
    roomId: 'room-1',
    roomNumber: 'LT-101',
    building: 'Main',
    floor: 1,
    seated: 45,
    present: 42,
    absent: 3,
    late: 0,
    other: 0,
    unmarked: 0,
    invigilators: [{ name: 'Dr. Priya Menon', role: 'LEAD_INVIGILATOR' }],
    mine: false,
    incidents: { total: 2, open: 1, highestOpenSeverity: 'CRITICAL' },
  };
  const SUMMARY = {
    totals: { seated: 45, present: 42, absent: 3, late: 0, other: 0, unmarked: 0 },
    lifecycle: [
      { status: 'DRAFT', at: '2026-12-03T05:38:00.000Z', actorName: 'Dr. Priya Menon' },
      { status: 'IN_PROGRESS', at: '2026-12-14T04:30:00.000Z', actorName: 'Dr. Priya Menon' },
      { status: 'COMPLETED', at: '2026-12-14T06:34:00.000Z', actorName: 'Dr. Priya Menon' },
    ],
    incidentTotals: { total: 2, open: 1, bySeverity: { LOW: 0, MEDIUM: 1, HIGH: 0, CRITICAL: 1 } },
    rooms: [room],
    incidents: [
      {
        id: 'inc-1',
        type: 'UNAUTHORIZED_MATERIAL',
        severity: 'CRITICAL',
        status: 'UNDER_REVIEW',
        studentLabel: 'CS24-001',
        roomNumber: 'LT-101',
        seatLabel: 'A1',
        reportedBy: 'Dr. Priya Menon',
        createdAt: '2026-12-14T05:00:00.000Z',
      },
    ],
  };

  it('shows when it ended, the KPIs, per-room attendance, incidents and the status timeline instead of a next step', async () => {
    setUpBaseFixtures({ status: 'COMPLETED' });
    setMockExamSessionLive(SUMMARY);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="FACULTY" />);

    const summary = await screen.findByRole('region', { name: 'Exam summary' });
    const kpis = await within(summary).findByTestId('summary-kpis');
    expect(within(summary).getByTestId('completed-at')).toHaveTextContent('Completed · 14 Dec 2026, 12:04 pm');
    expect(kpis).toHaveTextContent('93.3%');
    expect(kpis).toHaveTextContent('42 of 45 students');
    expect(kpis).toHaveTextContent('1 Critical · 1 Medium');
    expect(within(summary).getByTestId('summary-room-row')).toHaveTextContent(/LT-101\s*Dr. Priya Menon\s*42 \/ 45\s*3\s*0/);
    expect(within(summary).getByTestId('summary-incident')).toHaveTextContent(
      /Critical\s*Unauthorized Material\s*CS24-001 · LT-101 · Row 1 · Column 1\s*Under review/,
    );
    const timeline = within(summary).getByTestId('summary-lifecycle');
    expect(
      within(timeline)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([expect.stringMatching(/^Completed · Dr. Priya Menon/), expect.stringMatching(/^In progress/), expect.stringMatching(/^Draft/)]);
    expect(screen.queryByTestId('next-step')).not.toBeInTheDocument();
    // The attendance report is an admin download.
    expect(within(summary).queryByRole('button', { name: /download attendance report/i })).not.toBeInTheDocument();
  });

  it('ADMIN: "Download attendance report" queues the CSV report and downloads it once ready', async () => {
    setUpBaseFixtures({ status: 'COMPLETED' });
    setMockExamSessionLive(SUMMARY);
    const requested: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.url.includes('/report')) requested.push(`${request.method} ${new URL(request.url).pathname}`);
    });
    const createObjectURL = vi.fn(() => 'blob:report');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const user = userEvent.setup();
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="ADMIN" />);

    const summary = await screen.findByRole('region', { name: 'Exam summary' });
    await user.click(within(summary).getByRole('button', { name: /download attendance report \(csv\)/i }));
    expect(await within(summary).findByRole('button', { name: /preparing report/i })).toBeDisabled();
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled(), { timeout: 10000 });
    expect(requested[0]).toBe('POST /reports/attendance');
    expect(requested.at(-1)).toMatch(/^GET \/report-jobs\/.+\/download$/);
    server.events.removeAllListeners();
  }, 15000);
});
