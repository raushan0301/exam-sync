import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  API_BASE_URL,
  setMockExamSessions,
  setMockExamSessionRooms,
  setMockExamSessionConflictResult,
  setMockConflictPreviewResult,
  LAST_CONFLICT_PREVIEW_BODY,
  setMockExamSessionRescheduleConflict,
  setMockQuizzes,
  setMockQuizRoomHolds,
  setMockSubjects,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
  ADMIN_USER,
  type MockExamSession,
  type MockQuiz,
} from './msw/handlers';

const push = vi.fn();
let currentSessionId = 'session-1';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: push }),
  useParams: () => ({ id: currentSessionId }),
}));

// Faculty-lifecycle-ownership change: session CREATION is now exclusively
// faculty-driven — the admin equivalent of this page is now a plain
// redirect stub (apps/web/app/admin/exam-sessions/new/page.tsx), so this
// suite's "New Exam Session" describe block below now exercises the
// faculty page instead. `ExamSessionDetailView` itself is unaffected here:
// it defaults to `role="FACULTY"` (fully actionable), which is exactly
// what every "Exam Session detail" test below already assumed.
import NewExamSessionPage from '@/app/faculty/exam-sessions/new/page';
import { ExamSessionDetailView } from '@/components/exam-session/ExamSessionDetailView';

const SUBJECT_ID = '11111111-1111-4111-8111-111111111111';

/** TimeInput renders three <select>s (Hour/Minute/AM-PM) inside a role="group" named by the field's label, instead of a single typeable text field. */
async function setTimeField(groupName: RegExp, hour12: string, minute: string, period: 'AM' | 'PM') {
  const group = screen.getByRole('group', { name: groupName });
  await userEvent.selectOptions(within(group).getByLabelText('Hour'), hour12);
  await userEvent.selectOptions(within(group).getByLabelText('Minute'), minute);
  await userEvent.selectOptions(within(group).getByLabelText('AM or PM'), period);
}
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
    status: 'DRAFT',
    createdByAdminId: ADMIN_USER.id,
    version: 1,
    quizIds: [],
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
    subjectId: SUBJECT_ID,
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

beforeEachReset();

function beforeEachReset() {
  // vitest hoists describe/it registration; per-test reset happens inline
  // in each test via explicit setMock* calls below (matches the existing
  // quiz-lifecycle.test.tsx pattern — no global beforeEach in this suite).
}

describe('New Exam Session (3-step wizard)', () => {
  // Future dates: the wizard refuses a date in the past.
  const quiz = (over: Partial<MockQuiz> = {}) => makeQuiz({ preferredDate: '2030-02-01', preferredTime: '1970-01-01T10:00:00.000Z', ...over });

  async function fillDetails(date = '2030-04-01') {
    await userEvent.type(screen.getByLabelText(/session name/i), 'Final Session');
    await userEvent.type(screen.getByLabelText(/^date/i), date);
    await setTimeField(/start time/i, '9', '00', 'AM');
    await setTimeField(/end time/i, '11', '00', 'AM');
  }

  async function toReview() {
    await userEvent.click(screen.getByRole('button', { name: /next: quizzes/i }));
    await userEvent.click(await screen.findByRole('checkbox', { name: /approved quiz/i }));
    await userEvent.click(screen.getByRole('button', { name: /next: review/i }));
  }

  it('goes details → quizzes → review, checks conflicts, then creates the session and attaches the quiz', async () => {
    signInAsAdmin();
    setMockExamSessions([]);
    setMockQuizzes([quiz()]);
    setMockConflictPreviewResult({ hard: [], warnings: [] });
    push.mockClear();

    renderWithProviders(<NewExamSessionPage />);
    await screen.findByRole('heading', { name: 'Session details' });
    await fillDetails();
    expect(screen.getByText('2 h 0 min')).toBeInTheDocument();
    await toReview();

    expect(await screen.findByText(/no conflicts/i)).toBeInTheDocument();
    expect(LAST_CONFLICT_PREVIEW_BODY).toEqual({ quiz_ids: ['quiz-1'], session_date: '2030-04-01', start_time: '09:00', end_time: '11:00' });
    await userEvent.click(screen.getByRole('button', { name: /create session/i }));

    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(push.mock.calls[0][0]).toMatch(/^\/faculty\/exam-sessions\/.+/);
  });

  it('fills the schedule from a quiz’s approved slot in one click', async () => {
    signInAsAdmin();
    setMockExamSessions([]);
    setMockQuizzes([quiz()]);

    renderWithProviders(<NewExamSessionPage />);
    await userEvent.click(await screen.findByRole('button', { name: /approved quiz.*01 feb 2030/i }));

    expect(screen.getByLabelText(/session name/i)).toHaveValue('Approved Quiz — Exam');
    expect(screen.getByLabelText(/^date/i)).toHaveValue('2030-02-01');
    expect(screen.getByText('1 h 0 min')).toBeInTheDocument();
  });

  it('stops on step 1 with errors for missing fields and a date in the past', async () => {
    signInAsAdmin();
    setMockExamSessions([]);
    setMockQuizzes([quiz()]);

    renderWithProviders(<NewExamSessionPage />);
    await screen.findByRole('heading', { name: 'Session details' });
    await userEvent.click(screen.getByRole('button', { name: /next: quizzes/i }));
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Session details' })).toBeInTheDocument();

    await fillDetails('2020-01-01');
    await userEvent.click(screen.getByRole('button', { name: /next: quizzes/i }));
    expect(await screen.findByText(/can.t be in the past/i)).toBeInTheDocument();
  });

  it('blocks "Create session" when the conflict check finds a clash, and says why', async () => {
    signInAsAdmin();
    setMockExamSessions([]);
    setMockQuizzes([quiz()]);
    setMockConflictPreviewResult({
      hard: [{ type: 'STUDENT_OVERLAP', message: 'Asha Rao (23CSE001) already has an active assignment in "Mid-Term", whose time window overlaps this session (BR-019).' }],
      warnings: [],
    });

    renderWithProviders(<NewExamSessionPage />);
    await screen.findByRole('heading', { name: 'Session details' });
    await fillDetails();
    await toReview();

    expect(await screen.findByText(/1 conflict to fix first/i)).toBeInTheDocument();
    expect(screen.getByText(/Asha Rao \(23CSE001\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create session/i })).toBeDisabled();
    setMockConflictPreviewResult({ hard: [], warnings: [] });
  });

  describe('held rooms vs the approved date and time', () => {
    const HELD = { 'quiz-1': [{ roomId: 'room-a', kind: 'MAIN' as const, seatsHeld: 60, holdDate: '2030-02-01', startTime: '1970-01-01T10:00:00.000Z', endTime: '1970-01-01T11:00:00.000Z' }] };

    it('asks first when the session is for a DIFFERENT date or time than the quiz’s held rooms — and says what will happen', async () => {
      signInAsAdmin();
      setMockExamSessions([]);
      setMockQuizzes([quiz()]);
      setMockQuizRoomHolds(HELD);
      push.mockClear();

      renderWithProviders(<NewExamSessionPage />);
      await screen.findByRole('heading', { name: 'Session details' });
      await fillDetails();
      await toReview();
      await screen.findByText(/no conflicts/i);
      await userEvent.click(screen.getByRole('button', { name: /create session/i }));

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Different date or time — held rooms will be released')).toBeInTheDocument();
      expect(within(dialog).getByText(/held for 2030-02-01, 10:00–11:00/)).toBeInTheDocument();
      expect(within(dialog).getByText(/request rooms again and an admin must approve/i)).toBeInTheDocument();
      expect(push).not.toHaveBeenCalled();

      await userEvent.click(within(dialog).getByRole('button', { name: /release rooms and continue/i }));
      await waitFor(() => expect(push).toHaveBeenCalled());
      setMockQuizRoomHolds({});
    });

    it('"Keep the approved time" closes the dialog and creates nothing', async () => {
      signInAsAdmin();
      setMockExamSessions([]);
      setMockQuizzes([quiz()]);
      setMockQuizRoomHolds(HELD);
      push.mockClear();

      renderWithProviders(<NewExamSessionPage />);
      await screen.findByRole('heading', { name: 'Session details' });
      await fillDetails();
      await toReview();
      await screen.findByText(/no conflicts/i);
      await userEvent.click(screen.getByRole('button', { name: /create session/i }));
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /keep the approved time/i }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(push).not.toHaveBeenCalled();
      setMockQuizRoomHolds({});
    });

    it('does not ask when the session is at exactly the approved date and time', async () => {
      signInAsAdmin();
      setMockExamSessions([]);
      setMockQuizzes([quiz()]);
      setMockQuizRoomHolds(HELD);
      push.mockClear();

      renderWithProviders(<NewExamSessionPage />);
      await userEvent.click(await screen.findByRole('button', { name: /approved quiz.*01 feb 2030/i }));
      await toReview();
      await screen.findByText(/no conflicts/i);
      await userEvent.click(screen.getByRole('button', { name: /create session/i }));

      await waitFor(() => expect(push).toHaveBeenCalled());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      setMockQuizRoomHolds({});
    });
  });

  it('offers only approved quizzes not yet in a session whose date has not passed', async () => {
    signInAsAdmin();
    setMockExamSessions([makeSession({ id: 'session-existing', quizIds: ['quiz-1'], status: 'IN_PROGRESS' })]);
    setMockQuizzes([
      quiz({ id: 'quiz-1', title: 'Already Scheduled Quiz' }),
      quiz({ id: 'quiz-2', title: 'Fresh Quiz', preferredDate: '2099-01-10' }),
      quiz({ id: 'quiz-3', title: 'Past Date Quiz', preferredDate: '2020-01-10' }),
    ]);

    renderWithProviders(<NewExamSessionPage />);
    await screen.findByRole('heading', { name: 'Session details' });
    await fillDetails();
    await userEvent.click(screen.getByRole('button', { name: /next: quizzes/i }));

    expect(await screen.findByRole('checkbox', { name: /fresh quiz/i })).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.queryByText('Already Scheduled Quiz')).not.toBeInTheDocument();
    expect(screen.queryByText('Past Date Quiz')).not.toBeInTheDocument();
  });

  it('shows an empty state on the quizzes step when there are no approved quizzes', async () => {
    signInAsAdmin();
    setMockExamSessions([]);
    setMockQuizzes([]);

    renderWithProviders(<NewExamSessionPage />);
    await screen.findByRole('heading', { name: 'Session details' });
    await fillDetails();
    await userEvent.click(screen.getByRole('button', { name: /next: quizzes/i }));

    expect(await screen.findByText(/no approved quizzes yet/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /next: review/i })).toBeDisabled();
  });
});

describe('Exam Session detail', () => {
  it('loads and shows status, quizzes, and rooms', async () => {
    signInAsAdmin();
    currentSessionId = 'session-1';
    setMockExamSessions([makeSession({ id: 'session-1', quizIds: ['quiz-1'] })]);
    setMockQuizzes([makeQuiz({ id: 'quiz-1' })]);
    setMockSubjects([
      { id: SUBJECT_ID, departmentId: 'd1', programId: null, code: 'CS101', name: 'Intro to CS', credits: 4, isActive: true, createdAt: NOW, updatedAt: NOW },
    ]);
    setMockExamSessionRooms([]);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Midterm Session' })).toBeInTheDocument();
    expect(screen.getAllByText('Draft').length).toBeGreaterThan(0);
    expect(await screen.findByText('Approved Quiz')).toBeInTheDocument();
  });

  it('attaches an approved quiz to a DRAFT session', async () => {
    signInAsAdmin();
    currentSessionId = 'session-1';
    setMockExamSessions([makeSession({ id: 'session-1', quizIds: [] })]);
    setMockQuizzes([makeQuiz({ id: 'quiz-2', title: 'Attachable Quiz', preferredDate: '2099-01-10' })]);
    setMockExamSessionRooms([]);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    expect(screen.getByText('No quizzes attached yet.')).toBeInTheDocument();

    const select = screen.getByLabelText(/attach a quiz/i);
    await waitFor(() => expect(within(select).getByText(/^Attachable Quiz · /)).toBeInTheDocument());
    await userEvent.selectOptions(select, 'quiz-2');
    await userEvent.click(screen.getByRole('button', { name: /^attach$/i }));

    await waitFor(() => expect(screen.getByText('Attachable Quiz')).toBeInTheDocument());
  });

  it('detaches an attached quiz', async () => {
    signInAsAdmin();
    currentSessionId = 'session-1';
    setMockExamSessions([makeSession({ id: 'session-1', quizIds: ['quiz-1'] })]);
    setMockQuizzes([makeQuiz({ id: 'quiz-1' })]);
    setMockExamSessionRooms([]);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByText('Approved Quiz');
    await userEvent.click(screen.getByRole('button', { name: /detach/i }));

    await waitFor(() => expect(screen.getByText('No quizzes attached yet.')).toBeInTheDocument());
  });

  it('offers a just-detached quiz in the Attach picker again (the quiz list is refreshed)', async () => {
    signInAsAdmin();
    currentSessionId = 'session-1';
    setMockExamSessions([makeSession({ id: 'session-1', quizIds: ['quiz-1'] })]);
    setMockQuizzes([makeQuiz({ id: 'quiz-1', preferredDate: '2099-01-10' })]);
    setMockExamSessionRooms([]);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByText('Approved Quiz');
    const select = screen.getByLabelText(/attach a quiz/i);
    // While attached here it is not offered.
    await waitFor(() => expect(within(select).queryByText(/^Approved Quiz · /)).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /detach/i }));
    await waitFor(() => expect(screen.getByText('No quizzes attached yet.')).toBeInTheDocument());
    await waitFor(() => expect(within(screen.getByLabelText(/attach a quiz/i)).getByText(/^Approved Quiz · /)).toBeInTheDocument());
  });

  it('reschedules a DRAFT session', async () => {
    signInAsAdmin();
    currentSessionId = 'session-1';
    setMockExamSessions([makeSession({ id: 'session-1' })]);
    setMockQuizzes([]);
    setMockExamSessionRooms([]);
    setMockExamSessionRescheduleConflict(false);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /^reschedule$/i }));

    const dialog = await screen.findByRole('dialog');
    const dateField = within(dialog).getByLabelText(/date/i);
    await userEvent.clear(dateField);
    await userEvent.type(dateField, '2026-05-01');
    await userEvent.click(within(dialog).getByRole('button', { name: /^reschedule$/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows structured conflict details on a reschedule 409', async () => {
    signInAsAdmin();
    currentSessionId = 'session-1';
    setMockExamSessions([makeSession({ id: 'session-1' })]);
    setMockQuizzes([]);
    setMockExamSessionRooms([]);
    setMockExamSessionRescheduleConflict(true);

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /^reschedule$/i }));

    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /^reschedule$/i }));

    expect(await within(dialog).findByText(/hard conflict/i)).toBeInTheDocument();
    setMockExamSessionRescheduleConflict(false);
  });

  it('checks conflicts and displays hard vs warning distinctly', async () => {
    signInAsAdmin();
    currentSessionId = 'session-1';
    setMockExamSessions([makeSession({ id: 'session-1' })]);
    setMockQuizzes([]);
    setMockExamSessionRooms([]);
    setMockExamSessionConflictResult({
      hard: [{ type: 'ROOM_OVERLAP', roomId: 'room-1', message: 'Room is double-booked.' }],
      warnings: [{ type: 'FACULTY_OVERLAP', facultyId: 'fac-1', message: 'Faculty has a soft overlap.' }],
    });

    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click(screen.getByRole('button', { name: /check conflicts/i }));

    expect(await screen.findByText(/1 hard conflict/i)).toBeInTheDocument();
    expect(screen.getByText(/1 warning/i)).toBeInTheDocument();
    setMockExamSessionConflictResult({ hard: [], warnings: [] });
  });
});
