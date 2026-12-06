import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { server } from './msw/server';
import { API_BASE_URL, STUDENT_ACCESS_TOKEN, STUDENT_REFRESH_TOKEN, setMockMyExamSchedule, setMockNotifications } from './msw/handlers';
import StudentDashboardPage from '@/app/student/dashboard/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/student/dashboard',
}));

function signInAsStudent() {
  setTokens(STUDENT_ACCESS_TOKEN, STUDENT_REFRESH_TOKEN);
}

describe('Student dashboard', () => {
  const exam = (overrides: Record<string, unknown> = {}) => ({
    examSessionId: 'sess-1',
    sessionName: 'Midterm',
    sessionDate: '2026-12-20',
    startTime: '10:00',
    endTime: '11:00',
    sessionStatus: 'NOTIFIED',
    quiz: { id: 'quiz-1', title: 'DBMS Quiz', durationMinutes: 60, subjectCode: 'CS301', subjectName: 'DBMS' },
    assignmentStatus: 'ASSIGNED',
    room: { building: 'A', roomNumber: '101', floor: 1 },
    seatLabel: 'C4',
    attendanceStatus: null,
    detained: null,
    ...overrides,
  });

  it('says there are no exams yet when the student has none', async () => {
    signInAsStudent();
    setMockNotifications([]);
    setMockMyExamSchedule([]);

    renderWithProviders(<StudentDashboardPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'My exams' })).toBeInTheDocument();
    expect(await screen.findByText('No exams scheduled')).toBeInTheDocument();
  });

  it('lists upcoming exams with room and seat, and past ones with attendance', async () => {
    signInAsStudent();
    setMockNotifications([]);
    setMockMyExamSchedule([
      exam({
        examSessionId: 'sess-2',
        sessionDate: '2026-12-22',
        quiz: { id: 'quiz-2', title: 'OS Quiz', durationMinutes: 45, subjectCode: 'CS302', subjectName: 'OS' },
        room: null,
        seatLabel: null,
        sessionStatus: 'SEATING_GENERATION',
      }),
      exam(),
      exam({
        examSessionId: 'sess-0',
        quiz: { id: 'quiz-0', title: 'Maths Quiz', durationMinutes: 30, subjectCode: 'MA101', subjectName: 'Maths' },
        sessionStatus: 'COMPLETED',
        attendanceStatus: 'PRESENT',
      }),
    ]);

    renderWithProviders(<StudentDashboardPage />);

    // Soonest upcoming exam is the hero card, with its room and seat in large type.
    const next = await screen.findByRole('region', { name: 'Next exam' });
    expect(within(next).getByRole('heading', { name: 'DBMS Quiz' })).toBeInTheDocument();
    expect(within(next).getByText('Seat assigned')).toBeInTheDocument();
    expect(within(next).getByTestId('next-exam-room')).toHaveTextContent('101');
    expect(within(next).getByTestId('next-exam-seat')).toHaveTextContent('C4');
    expect(within(next).getByText(/arrive 15 min early/i)).toBeInTheDocument();
    // The later one has no seat yet.
    const upcoming = screen.getByRole('region', { name: 'Upcoming exams' });
    expect(within(upcoming).getByTestId('upcoming-exam')).toHaveTextContent('OS Quiz');
    expect(within(upcoming).getByText(/seat will appear here once seating is finalized/i)).toBeInTheDocument();
    const past = screen.getByRole('region', { name: 'Past exams' });
    expect(within(past).getByText('Maths Quiz')).toBeInTheDocument();
    expect(within(past).getByText('Present')).toBeInTheDocument();
  });

  it('the hero card counts down to the exam', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T04:30:00.000Z')); // 10:00 IST, 8 days before
    signInAsStudent();
    setMockNotifications([]);
    setMockMyExamSchedule([exam()]);

    renderWithProviders(<StudentDashboardPage />);

    expect(await screen.findByTestId('next-exam-countdown')).toHaveTextContent('In 8 days');
    vi.useRealTimers();
  });

  it('tells a detained student they may not sit the exam, and why', async () => {
    signInAsStudent();
    setMockNotifications([]);
    setMockMyExamSchedule([exam({ detained: { reason: 'ATTENDANCE_SHORTAGE', note: null }, room: null, seatLabel: null })]);

    renderWithProviders(<StudentDashboardPage />);

    expect(await screen.findByText(/not permitted to sit this exam — Attendance shortage/)).toBeInTheDocument();
    const next = screen.getByRole('region', { name: 'Next exam' });
    expect(within(next).getByText('Not permitted')).toBeInTheDocument();
    expect(within(next).queryByTestId('next-exam-seat')).not.toBeInTheDocument();
  });

  it('loading state renders a skeleton for the notifications panel', () => {
    signInAsStudent();
    renderWithProviders(<StudentDashboardPage />);

    expect(screen.queryByText('No notifications yet')).not.toBeInTheDocument();
  });

  it('success state renders real notifications from the mocked response', async () => {
    signInAsStudent();
    setMockNotifications([
      {
        id: 'n1',
        eventType: 'QUIZ_APPROVED',
        channel: 'IN_APP',
        payload: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        sentAt: '2026-01-01T00:00:00.000Z',
        readAt: null,
      },
    ]);

    renderWithProviders(<StudentDashboardPage />);

    expect(await screen.findByText('Quiz approved')).toBeInTheDocument();
    expect(await screen.findByText('1 unread')).toBeInTheDocument();
  });

  it('empty state renders "No notifications yet" when the list is empty', async () => {
    signInAsStudent();
    setMockNotifications([]);

    renderWithProviders(<StudentDashboardPage />);

    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
  });

  it('error state renders with a working retry that re-fetches', async () => {
    signInAsStudent();
    let calls = 0;
    server.use(
      http.get(`${API_BASE_URL}/me/notifications`, () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({ message: 'boom' }, { status: 500 });
        }
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );

    renderWithProviders(<StudentDashboardPage />);

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    const retryButton = screen.getByRole('button', { name: /retry/i });
    retryButton.click();

    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(screen.getByText('No notifications yet')).toBeInTheDocument());
  });
});
