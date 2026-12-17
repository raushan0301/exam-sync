import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './msw/server';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  API_BASE_URL,
  setMockQuizzes,
  setMockRoomSuggestionAlternative,
  setMockQuizRoomHolds,
  getLastQuizRoomRequestBody,
  setMockQuizApprovalHistory,
  setMockSubjects,
  setMockBatches,
  setMockRooms,
  setMockRoomAllocationConflict,
  setMockSharedHolds,
  setMockEligibleStudentCount,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
  FACULTY_USER,
  type MockQuiz,
} from './msw/handlers';

async function setTimeField(groupName: RegExp | string, hour12: string, minute: string, period: 'AM' | 'PM') {
  const group = screen.getByRole('group', { name: groupName });
  await userEvent.selectOptions(within(group).getByLabelText('Hour'), hour12);
  await userEvent.selectOptions(within(group).getByLabelText('Minute'), minute);
  await userEvent.selectOptions(within(group).getByLabelText('AM or PM'), period);
}

const push = vi.fn();
let currentQuizId = 'quiz-1';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: push }),
  useParams: () => ({ id: currentQuizId }),
  useSearchParams: () => new URLSearchParams(),
}));

import FacultyQuizzesPage from '@/app/faculty/quizzes/page';
import NewQuizPage from '@/app/faculty/quizzes/new/page';
import { QuizDetailView } from '@/components/quiz/QuizDetailView';

const SUBJECT_ID = '11111111-1111-4111-8111-111111111111';
const BATCH_ID = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-01-01T00:00:00.000Z';

async function loginAs(email: string) {
  const res = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'correct-password' }),
  });
  const data = (await res.json()) as { access_token: string; refresh_token: string };
  setTokens(data.access_token, data.refresh_token);
}

function signInAsAdmin() {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
}

function seedSubjectAndBatch() {
  setMockSubjects([
    { id: SUBJECT_ID, departmentId: 'd1', programId: null, code: 'CS101', name: 'Intro to CS', credits: 4, isActive: true, createdAt: NOW, updatedAt: NOW },
  ]);
  setMockBatches([
    { id: BATCH_ID, programId: 'p1', year: '2026', section: 'A', subsection: 'A1', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
  ]);
}

function makeQuiz(overrides: Partial<MockQuiz> = {}): MockQuiz {
  return {
    id: 'quiz-1',
    title: 'Midterm',
    status: 'DRAFT',
    subjectId: SUBJECT_ID,
    createdByFacultyId: FACULTY_USER.id,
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

describe('Quiz list', () => {
  it('loads quizzes, counts them per status tab and filters by tab and search', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([
      makeQuiz({ id: 'q-draft', title: 'Draft Quiz', status: 'DRAFT' }),
      makeQuiz({ id: 'q-approved', title: 'Approved Quiz', status: 'APPROVED' }),
    ]);

    renderWithProviders(<FacultyQuizzesPage />);

    expect(await screen.findByText('Draft Quiz')).toBeInTheDocument();
    expect(screen.getByText('Approved Quiz')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /All\s*2/ })).toHaveAttribute('aria-selected', 'true');

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /Draft\s*1/ }));
    expect(screen.queryByText('Approved Quiz')).not.toBeInTheDocument();
    expect(screen.getByText('Draft Quiz')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /All/ }));
    await user.type(screen.getByPlaceholderText('Search quizzes or subject codes'), 'approved');
    expect(screen.getByText('Approved Quiz')).toBeInTheDocument();
    expect(screen.queryByText('Draft Quiz')).not.toBeInTheDocument();

    await user.clear(screen.getByPlaceholderText('Search quizzes or subject codes'));
    await user.type(screen.getByPlaceholderText('Search quizzes or subject codes'), 'nothing like this');
    await user.click(await screen.findByRole('button', { name: 'Clear filters' }));
    expect(screen.getAllByTestId('quiz-row')).toHaveLength(2);
  });

  it('lists current quizzes first and puts suspended and finished ones in a separate History card', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    const at = (h: number) => `2026-12-15T${String(h).padStart(2, '0')}:00:00.000Z`;
    const inSession = (status: 'COMPLETED' | 'IN_PROGRESS' | 'CANCELLED') => ({ id: `s-${status}`, status, name: `${status} exam`, sessionDate: '2026-12-15' });
    setMockQuizzes([
      makeQuiz({ id: '1', title: 'Suspended one', status: 'SUSPENDED', updatedAt: at(20) }),
      makeQuiz({ id: '2', title: 'Finished one', status: 'APPROVED', examSession: inSession('COMPLETED'), updatedAt: at(19) }),
      makeQuiz({ id: '3', title: 'Ongoing one', status: 'APPROVED', examSession: inSession('IN_PROGRESS'), updatedAt: at(12) }),
      makeQuiz({ id: '4', title: 'Unscheduled one', status: 'APPROVED', examSession: null, updatedAt: at(11) }),
      makeQuiz({ id: '5', title: 'Waiting one', status: 'SUBMITTED', updatedAt: at(10) }),
      makeQuiz({ id: '6', title: 'Draft one', status: 'DRAFT', updatedAt: at(9) }),
      makeQuiz({ id: '7', title: 'Rejected one', status: 'REJECTED', updatedAt: at(8) }),
    ]);

    renderWithProviders(<FacultyQuizzesPage />);

    await screen.findByText('Draft one');
    const titles = (table: string) =>
      within(screen.getByRole('table', { name: table }))
        .getAllByTestId('quiz-row')
        .map((r) => within(r).getAllByRole('link')[0].textContent);
    expect(titles('Current quizzes')).toEqual(['Ongoing one', 'Unscheduled one', 'Waiting one', 'Draft one', 'Rejected one']);
    expect(titles('Quiz history')).toEqual(['Suspended one', 'Finished one']);

    // A tab with nothing current still shows its history.
    await userEvent.setup().click(screen.getByRole('tab', { name: /Suspended\s*1/ }));
    expect(screen.getByTestId('quizzes-none-current')).toBeInTheDocument();
    expect(titles('Quiz history')).toEqual(['Suspended one']);
  });

  it("shows the admin's reason and a resubmit link on a rejected quiz", async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([makeQuiz({ id: 'q-rejected', title: 'Rejected Quiz', status: 'REJECTED', rejectionReason: 'Section B missing' })]);

    renderWithProviders(<FacultyQuizzesPage />);

    expect(await screen.findByTestId('rejection-reason')).toHaveTextContent('Admin reason: Section B missing');
    expect(screen.getByRole('link', { name: 'Fix and resubmit' })).toHaveAttribute('href', '/faculty/quizzes/q-rejected?edit=1');
  });

  it('moves a rejected quiz to History and back; it can be resubmitted from either place', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([makeQuiz({ id: 'q-rejected', title: 'Rejected Quiz', status: 'REJECTED', rejectionReason: 'Section B missing' })]);
    const user = userEvent.setup();

    renderWithProviders(<FacultyQuizzesPage />);

    await user.click(await screen.findByRole('button', { name: 'Move to History' }));
    const history = await screen.findByRole('table', { name: 'Quiz history' });
    expect(within(history).getByText('Rejected Quiz')).toBeInTheDocument();
    expect(within(history).getByRole('link', { name: 'Fix and resubmit' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Current quizzes' })).not.toBeInTheDocument();

    await user.click(within(history).getByRole('button', { name: 'Move back' }));
    expect(within(await screen.findByRole('table', { name: 'Current quizzes' })).getByText('Rejected Quiz')).toBeInTheDocument();
    expect(screen.queryByTestId('quiz-history')).not.toBeInTheDocument();
  });

  it('shows the first-quiz empty state', async () => {
    await loginAs('faculty@exam-sync.test');
    setMockQuizzes([]);

    renderWithProviders(<FacultyQuizzesPage />);

    expect(await screen.findByTestId('quizzes-empty')).toHaveTextContent('No quizzes yet');
  });
});

describe('Create quiz', () => {
  it('succeeds with valid data', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([]);
    const user = userEvent.setup();

    renderWithProviders(<NewQuizPage />);

    await user.type(screen.getByLabelText(/Title/i), 'New Quiz');
    await user.selectOptions(screen.getByLabelText(/Subject/i), SUBJECT_ID);
    await user.click(screen.getByLabelText('A/A1 (2026)'));
    await user.type(screen.getByLabelText(/Academic Year/i), '2025-2026');
    const semesterInput = screen.getByLabelText(/Semester/i);
    await user.clear(semesterInput);
    await user.type(semesterInput, '1');
    await user.type(screen.getByLabelText(/Number of Students/i), '60');
    await user.click(screen.getByRole('radio', { name: 'Quiz' }));
    await user.type(screen.getByLabelText(/Preferred Date/i), '2026-05-01');
    await setTimeField('Preferred Time', '10', '00', 'AM');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it('requires Exam Type, since a quiz cannot be submitted without it', async () => {
    push.mockClear();
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([]);
    const user = userEvent.setup();

    renderWithProviders(<NewQuizPage />);

    await user.type(screen.getByLabelText(/Title/i), 'New Quiz');
    await user.selectOptions(screen.getByLabelText(/Subject/i), SUBJECT_ID);
    await user.click(screen.getByLabelText('A/A1 (2026)'));
    await user.type(screen.getByLabelText(/Academic Year/i), '2025-2026');
    const semesterInput = screen.getByLabelText(/Semester/i);
    await user.clear(semesterInput);
    await user.type(semesterInput, '1');
    await user.type(screen.getByLabelText(/Number of Students/i), '60');
    await user.type(screen.getByLabelText(/Preferred Date/i), '2026-05-01');
    await setTimeField('Preferred Time', '10', '00', 'AM');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByText('Exam type is required.')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('auto-fills Number of Students from real enrollment once subject/batch/year/semester are picked, and stops once the faculty edits it themselves', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([]);
    setMockEligibleStudentCount(42);
    const user = userEvent.setup();

    renderWithProviders(<NewQuizPage />);

    await screen.findByLabelText('A/A1 (2026)');
    await user.selectOptions(screen.getByLabelText(/Subject/i), SUBJECT_ID);
    await user.click(screen.getByLabelText('A/A1 (2026)'));
    await user.type(screen.getByLabelText(/Academic Year/i), '2025-2026');
    const semesterInput = screen.getByLabelText(/Semester/i);
    await user.clear(semesterInput);
    await user.type(semesterInput, '1');

    await waitFor(() => expect(screen.getByLabelText(/Number of Students/i)).toHaveValue(42));
    expect(await screen.findByText(/Enrolled in this subject: 42/i)).toBeInTheDocument();

    // Faculty overrides it — a later re-fetch (e.g. toggling a batch) must not clobber their own value.
    await user.clear(screen.getByLabelText(/Number of Students/i));
    await user.type(screen.getByLabelText(/Number of Students/i), '75');
    setMockEligibleStudentCount(50);
    await user.click(screen.getByLabelText('A/A1 (2026)'));
    await user.click(screen.getByLabelText('A/A1 (2026)'));

    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText(/Number of Students/i)).toHaveValue(75);
  });

  it('shows validation errors for missing required fields', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([]);
    const user = userEvent.setup();

    renderWithProviders(<NewQuizPage />);
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByText('Title is required.')).toBeInTheDocument();
    expect(screen.getByText('Select at least one batch.')).toBeInTheDocument();
    expect(screen.getByTestId('quiz-form-errors')).toHaveTextContent(/errors prevent saving/);
  });

  it('"Submit for approval" creates the quiz and submits it in one go', async () => {
    push.mockClear();
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([]);
    const calls: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST') calls.push(new URL(request.url).pathname);
    });
    const user = userEvent.setup();

    renderWithProviders(<NewQuizPage />);

    await user.type(screen.getByLabelText(/Title/i), 'New Quiz');
    await user.selectOptions(screen.getByLabelText(/Subject/i), SUBJECT_ID);
    await user.click(screen.getByLabelText('A/A1 (2026)'));
    await user.type(screen.getByLabelText(/Academic Year/i), '2025-2026');
    const semesterInput = screen.getByLabelText(/Semester/i);
    await user.clear(semesterInput);
    await user.type(semesterInput, '1');
    await user.type(screen.getByLabelText(/Duration/i), '90');
    await user.type(screen.getByLabelText(/Number of Students/i), '60');
    await user.click(screen.getByRole('radio', { name: 'Mid-Term' }));
    await user.type(screen.getByLabelText(/Preferred Date/i), '2026-05-01');
    await setTimeField('Preferred Time', '10', '00', 'AM');
    expect(within(screen.getByTestId('quiz-form-checklist')).getAllByLabelText('Done')).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'Submit for approval' }));

    await waitFor(() => expect(push).toHaveBeenCalled());
    server.events.removeAllListeners();
    expect(calls[0]).toBe('/quizzes');
    expect(calls[1]).toMatch(/^\/quizzes\/.+\/submit$/);
  });
});

describe('Submit for approval', () => {
  it('succeeds for a complete draft', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    currentQuizId = 'q-submit';
    setMockQuizzes([makeQuiz({ id: 'q-submit', status: 'DRAFT' })]);
    setMockQuizApprovalHistory([]);
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-submit" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await user.click(screen.getByRole('button', { name: 'Submit for approval' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(screen.getAllByText('Submitted').length).toBeGreaterThan(0));
  });

  it("a REJECTED quiz shows the admin's reason, newest-first history with names, and resubmits from the editor", async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    currentQuizId = 'q-rej';
    setMockQuizzes([makeQuiz({ id: 'q-rej', status: 'REJECTED' })]);
    setMockQuizApprovalHistory([
      { id: 'h1', quizId: 'q-rej', action: 'SUBMITTED', actorId: 'f', reason: null, previousStatus: 'DRAFT', newStatus: 'SUBMITTED', createdAt: '2026-01-02T09:00:00.000Z', actorName: 'Dr. Sharma' },
      { id: 'h2', quizId: 'q-rej', action: 'REJECTED', actorId: 'a', reason: 'Section B missing', previousStatus: 'SUBMITTED', newStatus: 'REJECTED', createdAt: '2026-01-03T09:00:00.000Z', actorName: 'Admin' },
    ]);
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-rej" role="FACULTY" />);

    expect(await screen.findByTestId('rejected-banner')).toHaveTextContent('Rejected by Admin · Needs changes');
    expect(screen.getByTestId('rejected-banner')).toHaveTextContent('Section B missing');
    const entries = within(screen.getByTestId('approval-history')).getAllByRole('listitem');
    expect(entries[0]).toHaveTextContent('Rejected');
    expect(entries[1]).toHaveTextContent('Dr. Sharma');
    expect(entries[2]).toHaveTextContent('Created');

    await user.click(screen.getByRole('button', { name: 'Edit and resubmit' }));
    expect(await screen.findByRole('button', { name: 'Resubmit for approval' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
  });

  it('a SUSPENDED quiz (its session was suspended) explains why and can be resubmitted', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    currentQuizId = 'q-susp';
    setMockQuizzes([makeQuiz({ id: 'q-susp', status: 'SUSPENDED' })]);
    setMockQuizApprovalHistory([]);
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-susp" role="FACULTY" />);

    expect(await screen.findByText(/this quiz's exam session was suspended/i)).toBeInTheDocument();
    expect(screen.getAllByText('Suspended').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Submit for approval' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(screen.getAllByText('Submitted').length).toBeGreaterThan(0));
  });

  it('shows the real 422 completeness message for an incomplete quiz', async () => {
    await loginAs('faculty@exam-sync.test');
    seedSubjectAndBatch();
    setMockQuizzes([makeQuiz({ id: 'q-incomplete', status: 'DRAFT', durationMinutes: null, studentCount: null })]);
    setMockQuizApprovalHistory([]);
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-incomplete" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await user.click(screen.getByRole('button', { name: 'Submit for approval' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

    expect(await screen.findByText(/missing required fields/i)).toBeInTheDocument();
    expect(screen.getByText(/duration_minutes/)).toBeInTheDocument();
  });
});

describe('Editing a saved quiz', () => {
  it('keeps the saved time, and saving without touching it sends the same time', async () => {
    seedSubjectAndBatch();
    setMockQuizzes([makeQuiz({ id: 'q-edit', status: 'DRAFT', preferredDate: '2030-02-01T00:00:00.000Z', preferredTime: '1970-01-01T14:05:00.000Z' })]);
    setMockQuizApprovalHistory([]);
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.patch(`${API_BASE_URL}/quizzes/:id`, async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(makeQuiz({ id: 'q-edit', status: 'DRAFT' }));
      }),
    );
    renderWithProviders(<QuizDetailView quizId="q-edit" role="FACULTY" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    const time = await screen.findByRole('group', { name: /preferred time/i });
    expect(within(time).getByLabelText('Hour')).toHaveDisplayValue(/^0?2$/);
    expect(within(time).getByLabelText('Minute')).toHaveDisplayValue('05');
    expect(within(time).getByLabelText('AM or PM')).toHaveDisplayValue('PM');
    expect(screen.queryByText(/1970/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(sent).toMatchObject({ preferred_date: '2030-02-01', preferred_time: '14:05' }));
  });
});

describe('Waiting for approval', () => {
  it('tells the faculty clearly that a submitted quiz is with the admin; the admin does not see it', async () => {
    seedSubjectAndBatch();
    setMockQuizzes([makeQuiz({ id: 'q-wait', status: 'SUBMITTED' })]);
    setMockQuizApprovalHistory([]);
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    const faculty = renderWithProviders(<QuizDetailView quizId="q-wait" role="FACULTY" />);
    expect(await screen.findByTestId('waiting-for-review')).toHaveTextContent('Waiting for admin approval');
    faculty.unmount();

    signInAsAdmin();
    renderWithProviders(<QuizDetailView quizId="q-wait" role="ADMIN" />);
    await screen.findByRole('button', { name: 'Approve' });
    expect(screen.queryByTestId('waiting-for-review')).not.toBeInTheDocument();
  });
});

describe('Approve / reject', () => {
  it('approve sends If-Match and succeeds', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    const quiz = makeQuiz({ id: 'q-approve', status: 'SUBMITTED', version: 3, createdByFacultyId: 'some-other-faculty' });
    setMockQuizzes([quiz]);
    setMockQuizApprovalHistory([]);

    let capturedIfMatch: string | null = null;
    server.use(
      http.post(`${API_BASE_URL}/quizzes/:id/approve`, async ({ request }) => {
        capturedIfMatch = request.headers.get('if-match');
        return HttpResponse.json({ ...quiz, status: 'APPROVED', version: (quiz.version ?? 1) + 1 });
      }),
    );
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-approve" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(capturedIfMatch).toBe('3'));
  });

  it('handles a 409 version conflict on approve', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    const quiz = makeQuiz({ id: 'q-conflict', status: 'SUBMITTED', version: 5, createdByFacultyId: 'some-other-faculty' });
    setMockQuizzes([quiz]);
    setMockQuizApprovalHistory([]);
    server.use(
      http.post(`${API_BASE_URL}/quizzes/:id/approve`, () =>
        HttpResponse.json({ message: 'Quiz has been modified since it was last read (version mismatch).' }, { status: 409 }),
      ),
    );
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-conflict" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

    expect((await screen.findAllByText(/changed by someone else/i)).length).toBeGreaterThan(0);
  });

  it('requires a reason in the UI and succeeds once one is given', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    const quiz = makeQuiz({ id: 'q-reject', status: 'SUBMITTED', version: 1, createdByFacultyId: 'some-other-faculty' });
    setMockQuizzes([quiz]);
    setMockQuizApprovalHistory([]);
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-reject" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Reject' })).toBeDisabled();

    await user.type(within(dialog).getByLabelText(/Reason/i), 'Needs more instructions.');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));

    await waitFor(() => expect(screen.getAllByText('Rejected').length).toBeGreaterThan(0));
  });
});

describe('Quiz-stage room suggestion', () => {
  const ROOM_A = { id: 'room-a', building: 'A', floor: 1, roomNumber: '101', capacity: 100, rows: 10, columns: 10, status: 'ACTIVE' as const, accessibilityInfo: null, createdAt: NOW, updatedAt: NOW };

  it('faculty sees room-suggestion strategies for a DRAFT quiz and can submit a request', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    setMockQuizzes([makeQuiz({ id: 'q-rooms', status: 'DRAFT' })]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A]);

    renderWithProviders(<QuizDetailView quizId="q-rooms" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    expect(screen.queryByText(/column empty/i)).not.toBeInTheDocument();
    await screen.findByText(/Fewest Classes/i);
    expect(screen.queryByText(/Sequential/i)).not.toBeInTheDocument(); // retired
    await userEvent.click(screen.getByRole('button', { name: /save room request/i }));

    await waitFor(() => expect(screen.getByText(/room request saved/i)).toBeInTheDocument());
  });

  it('tells the faculty when a suggested room is shared with another approved quiz at that time', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    setMockQuizzes([makeQuiz({ id: 'q-shared', status: 'DRAFT', studentCount: 10 })]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A]);
    setMockSharedHolds({ 'room-a': [{ quizId: 'q-c', quizTitle: 'Quiz C', seats: 3 }] });

    renderWithProviders(<QuizDetailView quizId="q-shared" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await screen.findByText(/Fewest Classes/i);
    const notes = await screen.findAllByTestId('shared-room-note');
    expect(notes[0]).toHaveTextContent(/Quiz C holds 3 seats at this time/i);
  });

  it('the selected strategy card follows hand-made room changes: edited badge, real rooms and seat split, and back to the suggestion on click', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    const ROOM_SMALL = { ...ROOM_A, id: 'room-small', roomNumber: '102', capacity: 20 };
    setMockQuizzes([makeQuiz({ id: 'q-edit', status: 'DRAFT', studentCount: 60 })]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A, ROOM_SMALL]);
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-edit" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await screen.findByText(/Fewest Classes/i);
    // As suggested: room 101 holds all 60, nothing edited yet.
    expect(screen.getAllByText(/A 101 — 60\/100/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Edited by you/i)).not.toBeInTheDocument();

    // Swap by hand: add room 102 from the dropdown, then take 101 out.
    await user.click(await screen.findByRole('button', { name: /add another room/i }));
    await user.click(await screen.findByRole('option', { name: /Room 102/i }));
    await user.click(screen.getByRole('checkbox', { name: /Room 101/i }));

    expect((await screen.findAllByText(/Edited by you/i)).length).toBe(1);
    expect(screen.getByTestId('custom-plan-note')).toBeInTheDocument();
    // The card now shows the rooms actually picked — only 20 seats, so it falls short.
    expect(screen.getAllByText(/A 102 — 20\/20/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Falls short — only 20 of 60 seats/i)).toBeInTheDocument();

    // Clicking the card goes back to the suggestion.
    await user.click(screen.getByRole('button', { name: /Fewest Classes/i }));
    await waitFor(() => expect(screen.queryByText(/Edited by you/i)).not.toBeInTheDocument());
    expect(screen.getAllByText(/A 101 — 60\/100/).length).toBeGreaterThan(0);
  });

  it('when fewer rooms are possible by leaving the building, it asks — nothing is chosen for the faculty', async () => {
    setMockRoomSuggestionAlternative(true);
    try {
      signInAsAdmin();
      seedSubjectAndBatch();
      setMockQuizzes([makeQuiz({ id: 'q-rooms-choice', status: 'DRAFT' })]);
      setMockQuizApprovalHistory([]);
      setMockRooms([ROOM_A, { ...ROOM_A, id: 'room-b', roomNumber: '102' }]);
      renderWithProviders(<QuizDetailView quizId="q-rooms-choice" role="FACULTY" />);

      await screen.findByRole('heading', { level: 1, name: 'Midterm' });

      const choice = await screen.findByTestId('location-choice');
      expect(within(choice).getByText(/which do you prefer/i)).toBeInTheDocument();
      expect(within(choice).getByText(/stay together/i)).toBeInTheDocument();
      expect(within(choice).getByText(/fewest rooms overall/i)).toBeInTheDocument();
      expect(within(choice).getByText(/choose one to continue/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /save room request/i })).toBeDisabled(); // no rooms picked yet

      await userEvent.click(within(choice).getByLabelText(/stay together/i));
      expect(screen.getByRole('button', { name: /save room request/i })).toBeEnabled();
    } finally {
      setMockRoomSuggestionAlternative(false);
    }
  });

  it('faculty sees a student-schedule conflict banner on a DRAFT quiz, before ever submitting it', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    setMockQuizzes([makeQuiz({ id: 'q-rooms-draft-conflict', status: 'DRAFT' })]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A]);
    server.use(
      http.get(`${API_BASE_URL}/quizzes/:id/rooms/conflicts`, () =>
        HttpResponse.json({
          requestedRooms: [],
          backupRoom: null,
          strategy: null,
          studentConflicts: [
            { studentId: 's1', conflictingExamSessionId: 'other-session', message: 'Student "s1" already has an active assignment in exam session "other-session".' },
          ],
        }),
      ),
    );

    renderWithProviders(<QuizDetailView quizId="q-rooms-draft-conflict" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    expect(await screen.findByText(/Student schedule conflict/i)).toBeInTheDocument();
  });

  it('admin sees a live conflict preview for a SUBMITTED quiz with a pending room request', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    setMockQuizzes([
      makeQuiz({ id: 'q-rooms-admin', status: 'SUBMITTED', version: 2, requestedRoomIds: ['room-a'], roomAllocationStrategy: 'FEWEST_ROOMS' }),
    ]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A]);
    setMockRoomAllocationConflict(false);

    renderWithProviders(<QuizDetailView quizId="q-rooms-admin" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    expect(await screen.findByText(/Room 101/i)).toBeInTheDocument();
    expect(screen.getByText('Available')).toBeInTheDocument();
  });

  describe('backup room lock and held seats', () => {
    const ROOM_B = { id: 'room-b', building: 'A', floor: 1, roomNumber: '102', capacity: 100, rows: 10, columns: 10, status: 'ACTIVE' as const, accessibilityInfo: null, createdAt: NOW, updatedAt: NOW };

    it('faculty chooses whether the backup room is locked too, with each option explained, and the choice is sent', async () => {
      signInAsAdmin();
      seedSubjectAndBatch();
      setMockQuizzes([makeQuiz({ id: 'q-lock', status: 'DRAFT', requestedRoomIds: ['room-a'], backupRoomId: 'room-b' })]);
      setMockQuizApprovalHistory([]);
      setMockRooms([ROOM_A, ROOM_B]);
      renderWithProviders(<QuizDetailView quizId="q-lock" role="FACULTY" />);

      await screen.findByRole('heading', { level: 1, name: 'Midterm' });
      const choice = await screen.findByTestId('backup-lock-choice');
      expect(within(choice).getByText(/no other quiz can use those seats until your rooms are allocated/i)).toBeInTheDocument();
      expect(within(choice).getByText(/other quizzes may book the backup first/i)).toBeInTheDocument();

      await userEvent.click(within(choice).getByLabelText(/lock it too/i));
      await userEvent.click(screen.getByRole('button', { name: /update room request/i }));

      await waitFor(() => expect(getLastQuizRoomRequestBody()).toMatchObject({ backup_room_id: 'room-b', backup_locked: true }));
    });

    it('admin sees what approving will hold, can change the backup lock, and sees the held seats once approved', async () => {
      signInAsAdmin();
      seedSubjectAndBatch();
      setMockQuizzes([makeQuiz({ id: 'q-adm-lock', status: 'SUBMITTED', version: 2, requestedRoomIds: ['room-a'], backupRoomId: 'room-b', roomAllocationStrategy: 'FEWEST_ROOMS' })]);
      setMockQuizApprovalHistory([]);
      setMockRooms([ROOM_A, ROOM_B]);
      setMockRoomAllocationConflict(false);
      renderWithProviders(<QuizDetailView quizId="q-adm-lock" role="ADMIN" />);

      await screen.findByRole('heading', { level: 1, name: 'Midterm' });
      expect(await screen.findByText(/Approving holds these rooms/i)).toBeInTheDocument();
      await userEvent.click(within(await screen.findByTestId('backup-lock-choice')).getByLabelText(/lock it too/i));
      await waitFor(() => expect(getLastQuizRoomRequestBody()).toMatchObject({ backup_room_id: 'room-b', backup_locked: true }));
    });

    it('sends the admin\'s note with Approve even when it is typed after the last room change', async () => {
      signInAsAdmin();
      seedSubjectAndBatch();
      setMockQuizzes([makeQuiz({ id: 'q-note-approve', status: 'SUBMITTED', version: 2, requestedRoomIds: ['room-a'], backupRoomId: 'room-b', roomAllocationStrategy: 'FEWEST_ROOMS' })]);
      setMockQuizApprovalHistory([]);
      setMockRooms([ROOM_A, ROOM_B]);
      setMockRoomAllocationConflict(false);
      let body: unknown = null;
      server.use(
        http.post(`${API_BASE_URL}/quizzes/:id/approve`, async ({ request }) => {
          body = await request.json().catch(() => null);
          return HttpResponse.json({ id: 'q-note-approve', status: 'APPROVED', version: 3 });
        }),
      );
      const user = userEvent.setup();
      renderWithProviders(<QuizDetailView quizId="q-note-approve" role="ADMIN" />);

      await screen.findByRole('heading', { level: 1, name: 'Midterm' });
      await user.click(await screen.findByRole('button', { name: 'Remove' }));
      await user.type(await screen.findByLabelText(/Note to faculty/i), 'Backup removed - double-booked.');
      await user.click(screen.getByRole('button', { name: 'Approve' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }));

      await waitFor(() => expect(body).toEqual({ room_note: 'Backup removed - double-booked.' }));
    });

    it('sends the admin\'s note with Reject too', async () => {
      signInAsAdmin();
      seedSubjectAndBatch();
      setMockQuizzes([makeQuiz({ id: 'q-note-reject', status: 'SUBMITTED', version: 2, requestedRoomIds: ['room-a'], roomAllocationStrategy: 'FEWEST_ROOMS' })]);
      setMockQuizApprovalHistory([]);
      setMockRooms([ROOM_A, ROOM_B]);
      setMockRoomAllocationConflict(false);
      let body: unknown = null;
      server.use(
        http.post(`${API_BASE_URL}/quizzes/:id/reject`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ id: 'q-note-reject', status: 'REJECTED', version: 3 });
        }),
      );
      const user = userEvent.setup();
      renderWithProviders(<QuizDetailView quizId="q-note-reject" role="ADMIN" />);

      await screen.findByRole('heading', { level: 1, name: 'Midterm' });
      await user.type(await screen.findByLabelText(/Note to faculty/i), 'Pick a bigger room.');
      await user.click(screen.getByRole('button', { name: 'Reject' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/Reason/i), 'Needs more questions.');
      await user.click(within(dialog).getByRole('button', { name: 'Reject' }));

      await waitFor(() => expect(body).toEqual({ reason: 'Needs more questions.', room_note: 'Pick a bigger room.' }));
    });

    it('admin is told a requested room is shared with another approved quiz, and the timeline shows the held seats', async () => {
      signInAsAdmin();
      seedSubjectAndBatch();
      setMockQuizzes([makeQuiz({ id: 'q-adm-shared', status: 'SUBMITTED', version: 2, requestedRoomIds: ['room-a'], roomAllocationStrategy: 'FEWEST_ROOMS' })]);
      setMockQuizApprovalHistory([]);
      setMockRooms([ROOM_A, ROOM_B]);
      setMockRoomAllocationConflict(false);
      setMockSharedHolds({ 'room-a': [{ quizId: 'q-c', quizTitle: 'Quiz C', seats: 1 }] });

      renderWithProviders(<QuizDetailView quizId="q-adm-shared" role="ADMIN" />);

      await screen.findByRole('heading', { level: 1, name: 'Midterm' });
      expect(await screen.findByTestId('shared-room-note')).toHaveTextContent(/Quiz C holds 1 seat at this time.*shared, not full/i);
      expect(screen.getByText('Available')).toBeInTheDocument(); // still usable — it is shared, not blocked
      expect(await screen.findByTitle(/Seats held: 1 seat by Quiz C/i)).toBeInTheDocument();
      expect(screen.getByText(/Seats held by an approved quiz/i)).toBeInTheDocument();
    });

    it('once approved, shows which seats are held in which rooms', async () => {
      signInAsAdmin();
      seedSubjectAndBatch();
      setMockQuizzes([makeQuiz({ id: 'q-held', status: 'APPROVED', version: 3, requestedRoomIds: ['room-a'], backupRoomId: 'room-b', backupRoomLocked: true })]);
      setMockQuizApprovalHistory([]);
      setMockRooms([ROOM_A, ROOM_B]);
      setMockQuizRoomHolds({
        'q-held': [
          { roomId: 'room-a', kind: 'MAIN', seatsHeld: 30, holdDate: '2026-02-01', startTime: '1970-01-01T09:00:00.000Z', endTime: '1970-01-01T10:00:00.000Z' },
          { roomId: 'room-b', kind: 'BACKUP', seatsHeld: 30, holdDate: '2026-02-01', startTime: '1970-01-01T09:00:00.000Z', endTime: '1970-01-01T10:00:00.000Z' },
        ],
      });
      renderWithProviders(<QuizDetailView quizId="q-held" role="ADMIN" />);

      await screen.findByRole('heading', { level: 1, name: 'Midterm' });
      const alert = await screen.findByText(/Seats are held for this quiz/i);
      expect(alert.closest('div')).toHaveTextContent('30 seats');
      expect(alert.closest('div')).toHaveTextContent('(backup)');
      setMockQuizRoomHolds({});
    });
  });

  it('admin can swap in an alternative room when the requested one is unavailable', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    const ROOM_B = { id: 'room-b', building: 'A', floor: 1, roomNumber: '102', capacity: 100, rows: 10, columns: 10, status: 'ACTIVE' as const, accessibilityInfo: null, createdAt: NOW, updatedAt: NOW };
    setMockQuizzes([
      makeQuiz({ id: 'q-rooms-swap', status: 'SUBMITTED', version: 2, requestedRoomIds: ['room-a'], roomAllocationStrategy: 'FEWEST_ROOMS' }),
    ]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A, ROOM_B]);
    setMockRoomAllocationConflict(true);

    renderWithProviders(<QuizDetailView quizId="q-rooms-swap" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await screen.findByText('Unavailable');
    await userEvent.click(screen.getByRole('button', { name: /A 102 \(100\)/i }));

    await waitFor(() => expect(screen.queryByText(/Couldn't swap room/i)).not.toBeInTheDocument());
  });

  it('admin can remove the backup room with a note, and the faculty sees the note on their own view', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    const ROOM_B = { id: 'room-b', building: 'A', floor: 1, roomNumber: '102', capacity: 50, rows: 10, columns: 5, status: 'ACTIVE' as const, accessibilityInfo: null, createdAt: NOW, updatedAt: NOW };
    setMockQuizzes([
      makeQuiz({
        id: 'q-rooms-backup-remove',
        status: 'SUBMITTED',
        version: 2,
        requestedRoomIds: ['room-a'],
        backupRoomId: 'room-b',
        roomAllocationStrategy: 'FEWEST_ROOMS',
      }),
    ]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A, ROOM_B]);
    setMockRoomAllocationConflict(false);

    const { unmount } = renderWithProviders(<QuizDetailView quizId="q-rooms-backup-remove" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    await screen.findByText(/Backup room \(faculty-nominated\)/i);
    await userEvent.type(screen.getByLabelText(/Note to faculty/i), 'Backup room removed — it was double-booked.');
    await userEvent.click(screen.getByRole('button', { name: /^remove$/i }));

    await waitFor(() => expect(screen.queryByText(/Backup room \(faculty-nominated\)/i)).not.toBeInTheDocument());
    unmount();

    renderWithProviders(<QuizDetailView quizId="q-rooms-backup-remove" role="FACULTY" />);
    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    expect(await screen.findByText(/Backup room removed — it was double-booked\./i)).toBeInTheDocument();
  });

  it('admin sees a student-schedule conflict warning before approving (BR-019, surfaced pre-approval)', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    setMockQuizzes([
      makeQuiz({ id: 'q-student-conflict', status: 'SUBMITTED', version: 2, requestedRoomIds: [] }),
    ]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A]);
    server.use(
      http.get(`${API_BASE_URL}/quizzes/:id/rooms/conflicts`, () =>
        HttpResponse.json({
          requestedRooms: [],
          backupRoom: null,
          strategy: null,
          studentConflicts: [
            { studentId: 's1', conflictingExamSessionId: 'other-session', message: 'Student "s1" already has an active assignment in exam session "other-session".' },
          ],
        }),
      ),
    );

    renderWithProviders(<QuizDetailView quizId="q-student-conflict" role="ADMIN" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    expect(await screen.findByText(/Student schedule conflict/i)).toBeInTheDocument();
  });

  it('faculty sees their own requested rooms (read-only) on a SUBMITTED quiz', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    setMockQuizzes([
      makeQuiz({ id: 'q-rooms-faculty', status: 'SUBMITTED', version: 2, requestedRoomIds: ['room-a'], roomAllocationStrategy: 'FEWEST_ROOMS' }),
    ]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A]);
    setMockRoomAllocationConflict(false);

    renderWithProviders(<QuizDetailView quizId="q-rooms-faculty" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    expect(await screen.findByText(/Requested Rooms/i)).toBeInTheDocument();
    expect(await screen.findByText(/Room 101/i)).toBeInTheDocument();
  });

  it('still shows the requested rooms (read-only, no swap) once the quiz is APPROVED', async () => {
    signInAsAdmin();
    seedSubjectAndBatch();
    setMockQuizzes([
      makeQuiz({ id: 'q-rooms-approved', status: 'APPROVED', version: 3, requestedRoomIds: ['room-a'], roomAllocationStrategy: 'FEWEST_ROOMS' }),
    ]);
    setMockQuizApprovalHistory([]);
    setMockRooms([ROOM_A]);
    setMockRoomAllocationConflict(false);

    renderWithProviders(<QuizDetailView quizId="q-rooms-approved" role="FACULTY" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm' });
    expect(await screen.findByText(/Requested Rooms \(at approval time\)/i)).toBeInTheDocument();
    expect(await screen.findByText(/Room 101/i)).toBeInTheDocument();
  });
});
