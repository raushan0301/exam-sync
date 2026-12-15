import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { STUDENT_ACCESS_TOKEN, STUDENT_REFRESH_TOKEN, setMockMyExamSchedule, setMockNotifications, setMockStudentProfile } from './msw/handlers';
import StudentDashboardPage from '@/app/student/dashboard/page';
import { studentExam } from './student-fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/student/dashboard',
}));

function signInAsStudent() {
  setTokens(STUDENT_ACCESS_TOKEN, STUDENT_REFRESH_TOKEN);
}

describe('Student dashboard (My exams)', () => {
  it('greets generically and says there are no exams yet when the student has none', async () => {
    signInAsStudent();
    setMockNotifications([]);
    setMockMyExamSchedule([]);
    setMockStudentProfile(null);

    renderWithProviders(<StudentDashboardPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Hi there' })).toBeInTheDocument();
    expect(await screen.findByText('No exams scheduled')).toBeInTheDocument();
  });

  it('greets by first name with the roll number, shows the next exam big and the rest as upcoming', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T04:30:00.000Z'));
    signInAsStudent();
    setMockNotifications([]);
    setMockStudentProfile({
      name: 'Aarav Mehta',
      rollNumber: 'CS24-018',
      email: 'aarav@x.edu',
      program: { code: 'BE', name: 'B.E. CSE' },
      batch: { year: '2024', section: '3C1', subsection: '3C12' },
      term: { academicYear: '2026-27', semester: 5 },
      subjects: [],
    });
    setMockMyExamSchedule([
      studentExam({
        examSessionId: 'sess-2',
        sessionDate: '2026-12-22',
        quiz: { ...studentExam().quiz, id: 'quiz-2', title: 'OS Quiz', subjectCode: 'CS302' },
        room: null,
        seatLabel: null,
        seatPosition: null,
        sessionStatus: 'SEATING_GENERATION',
      }),
      studentExam(),
      studentExam({ examSessionId: 'sess-0', sessionDate: '2026-12-01', sessionStatus: 'COMPLETED', attendanceStatus: 'PRESENT' }),
    ]);

    renderWithProviders(<StudentDashboardPage />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Hi, Aarav' })).toBeInTheDocument();
    expect(screen.getByText('CS24-018')).toBeInTheDocument();
    const next = await screen.findByRole('region', { name: 'Next exam' });
    expect(within(next).getByRole('heading', { name: 'DBMS Quiz' })).toBeInTheDocument();
    expect(within(next).getByText('Seat assigned')).toBeInTheDocument();
    expect(within(next).getByTestId('next-exam-room')).toHaveTextContent('A-101');
    expect(within(next).getByTestId('next-exam-seat')).toHaveTextContent('Row 2 · Column 4');
    expect(within(next).getByTestId('next-exam-countdown')).toHaveTextContent('In 8 days');
    expect(within(next).getByRole('link', { name: /view room map/i })).toHaveAttribute('href', '/student/exams/sess-1');
    const upcoming = screen.getByRole('region', { name: 'Upcoming exams' });
    expect(within(upcoming).getByTestId('upcoming-exam')).toHaveTextContent('CS302 · OS Quiz');
    expect(within(upcoming).getByText('Seat pending')).toBeInTheDocument();
    // Past exams live on their own page.
    expect(screen.queryByText('Present')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('a pending seat says so instead of showing a room', async () => {
    signInAsStudent();
    setMockNotifications([]);
    setMockMyExamSchedule([studentExam({ room: null, seatLabel: null, seatPosition: null })]);

    renderWithProviders(<StudentDashboardPage />);

    const next = await screen.findByRole('region', { name: 'Next exam' });
    expect(within(next).getByText(/seat not assigned yet/i)).toBeInTheDocument();
    expect(within(next).queryByTestId('next-exam-seat')).not.toBeInTheDocument();
  });

  it('tells a detained student they may not sit the exam, and why', async () => {
    signInAsStudent();
    setMockNotifications([]);
    setMockMyExamSchedule([
      studentExam({ detained: { reason: 'FEE_DUES', note: 'Clear semester balance' }, room: null, seatLabel: null, seatPosition: null }),
    ]);

    renderWithProviders(<StudentDashboardPage />);

    const next = await screen.findByRole('region', { name: 'Next exam' });
    expect(within(next).getByText('Not permitted for this exam')).toBeInTheDocument();
    expect(within(next).getByText(/Reason: Fee dues — Clear semester balance/)).toBeInTheDocument();
    expect(within(next).queryByTestId('next-exam-seat')).not.toBeInTheDocument();
  });
});
