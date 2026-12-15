import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { STUDENT_ACCESS_TOKEN, STUDENT_REFRESH_TOKEN, setMockMyExamSchedule, setMockNotifications, setMockStudentProfile } from './msw/handlers';
import { studentExam } from './student-fixtures';
import StudentExamDetailPage from '@/app/student/exams/[sessionId]/page';
import StudentPastExamsPage from '@/app/student/past/page';
import StudentSubjectsPage from '@/app/student/subjects/page';
import StudentNotificationsPage from '@/app/student/notifications/page';
import { seatDirections, countdownLabel } from '@/lib/student-exams';

let params: Record<string, string> = {};
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/student/dashboard',
  useParams: () => params,
}));

const signIn = () => setTokens(STUDENT_ACCESS_TOKEN, STUDENT_REFRESH_TOKEN);

describe('student exam helpers', () => {
  it('words the seat position and the countdown', () => {
    expect(seatDirections({ row: 1, col: 3 })).toBe('row 2, 4th column from the left when facing the board');
    expect(seatDirections({ row: 0, col: 0 })).toBe('row 1, 1st column from the left when facing the board');
    const e = studentExam() as never;
    // 06:00 IST on the exam day → starts in 4h.
    expect(countdownLabel(e, Date.parse('2026-12-20T00:30:00Z'))).toBe('Today · starts in 4h');
    expect(countdownLabel(e, Date.parse('2026-12-19T04:30:00Z'))).toBe('Tomorrow · 10:00');
    expect(countdownLabel(e, Date.parse('2026-12-20T05:00:00Z'))).toBe('In progress · ends 11:00');
    expect(countdownLabel(e, Date.parse('2026-12-20T06:00:00Z'))).toBeNull();
  });
});

describe('Exam detail (screen 27)', () => {
  it('shows when, the room map with only my seat, directions and the teacher instructions', async () => {
    signIn();
    params = { sessionId: 'sess-1' };
    setMockMyExamSchedule([studentExam({ quiz: { ...studentExam().quiz, instructions: 'Answer all questions.\nNo notes.' } })]);

    renderWithProviders(<StudentExamDetailPage />);

    expect(await screen.findByRole('heading', { level: 1, name: /DBMS Quiz/ })).toBeInTheDocument();
    expect(screen.getByText('Sun, 20 Dec 2026')).toBeInTheDocument();
    const map = screen.getByTestId('seat-map');
    expect(within(map).getAllByTestId('my-seat')).toHaveLength(1);
    expect(within(map).getByText(/You · Row 2 · Column 4/)).toBeInTheDocument();
    expect(map).toHaveAttribute('aria-label', 'Room map — your seat is Row 2 · Column 4');
    expect(screen.getByText(/row 2, 4th column from the left when facing the board/)).toBeInTheDocument();
    expect(within(screen.getByTestId('exam-instructions')).getByText(/Answer all questions/)).toBeInTheDocument();
    expect(screen.getByText('Not marked yet')).toBeInTheDocument();
  });

  it('a detained student sees the reason instead of the room and checklist', async () => {
    signIn();
    params = { sessionId: 'sess-1' };
    setMockMyExamSchedule([
      studentExam({ detained: { reason: 'ATTENDANCE_SHORTAGE', note: null }, room: null, seatLabel: null, seatPosition: null }),
    ]);

    renderWithProviders(<StudentExamDetailPage />);

    const card = await screen.findByTestId('not-permitted');
    expect(within(card).getByText(/Reason: Attendance shortage/)).toBeInTheDocument();
    expect(screen.queryByTestId('seat-map')).not.toBeInTheDocument();
    expect(screen.queryByText('Before you go')).not.toBeInTheDocument();
  });

  it('says so when the exam is not on the schedule', async () => {
    signIn();
    params = { sessionId: 'nope' };
    setMockMyExamSchedule([studentExam()]);
    renderWithProviders(<StudentExamDetailPage />);
    expect(await screen.findByText('Exam not found')).toBeInTheDocument();
  });
});

describe('Past exams (screen 28)', () => {
  it('summarises attendance, groups by month and filters by subject', async () => {
    signIn();
    setMockMyExamSchedule([
      studentExam({
        examSessionId: 's3',
        sessionDate: '2026-11-03',
        sessionStatus: 'COMPLETED',
        attendanceStatus: 'ABSENT',
        quiz: { ...studentExam().quiz, id: 'q3', title: 'CN Quiz', subjectCode: 'CS304', subjectName: 'CN' },
      }),
      studentExam({ examSessionId: 's2', sessionDate: '2026-12-01', sessionStatus: 'COMPLETED', attendanceStatus: 'PRESENT' }),
      studentExam({
        examSessionId: 's1',
        sessionDate: '2026-12-02',
        sessionStatus: 'COMPLETED',
        detained: { reason: 'FEE_DUES', note: null },
        room: null,
        seatLabel: null,
      }),
      studentExam({ examSessionId: 'future', sessionDate: '2027-01-10' }),
    ]);

    renderWithProviders(<StudentPastExamsPage />);

    expect(await screen.findByTestId('past-summary')).toHaveTextContent('3 exams · 1 present · 1 absent');
    expect(screen.getAllByRole('region', { name: 'December 2026' })).toHaveLength(1);
    expect(screen.getAllByRole('region', { name: 'November 2026' })).toHaveLength(1);

    await userEvent.selectOptions(screen.getByLabelText('Subject'), 'CS304');
    expect(screen.getByTestId('past-summary')).toHaveTextContent('1 exam · 0 present · 1 absent');
  });

  it('empty state', async () => {
    signIn();
    setMockMyExamSchedule([studentExam({ sessionDate: '2027-01-10' })]);
    renderWithProviders(<StudentPastExamsPage />);
    expect(await screen.findByText('No past exams yet.')).toBeInTheDocument();
  });
});

describe('My subjects (screen 30)', () => {
  const profile = {
    name: 'Aarav Mehta',
    rollNumber: 'CS24-018',
    email: 'aarav@x.edu',
    program: { code: 'BE', name: 'B.E. CSE' },
    batch: { year: '2024', section: '3C1', subsection: '3C12' },
    term: { academicYear: '2026-27', semester: 5 },
    subjects: [
      { subjectId: 'a', code: 'CS301', name: 'Database Management Systems', credits: 4, teachers: ['Dr. Priya Nair'] },
      { subjectId: 'b', code: 'CS306', name: 'Compiler Design', credits: null, teachers: [] },
    ],
  };

  it('shows the profile and each subject with its teachers and next exam', async () => {
    signIn();
    setMockStudentProfile(profile);
    setMockMyExamSchedule([studentExam({ sessionDate: '2027-01-10' })]);

    renderWithProviders(<StudentSubjectsPage />);

    const card = await screen.findByTestId('student-profile');
    expect(within(card).getByText('Aarav Mehta')).toBeInTheDocument();
    expect(within(card).getByText('CS24-018')).toBeInTheDocument();
    expect(within(card).getByText('Semester 5 · 2026-27')).toBeInTheDocument();
    const [dbms, cd] = screen.getAllByTestId('subject-card');
    expect(dbms).toHaveTextContent('Dr. Priya Nair');
    expect(await within(dbms).findByText(/Next: DBMS Quiz · 10 Jan/)).toBeInTheDocument();
    expect(cd).toHaveTextContent('Teacher not assigned yet');
    expect(within(cd).getByText('No exam scheduled')).toBeInTheDocument();
  });

  it('empty subjects', async () => {
    signIn();
    setMockStudentProfile({ ...profile, term: null, subjects: [] });
    setMockMyExamSchedule([]);
    renderWithProviders(<StudentSubjectsPage />);
    expect(await screen.findByText("You're not enrolled in any subjects yet.")).toBeInTheDocument();
  });
});

describe('Student notifications (screen 29)', () => {
  it('has the student filters and links a seat notice to its exam', async () => {
    signIn();
    setMockNotifications([
      {
        id: 'n1',
        eventType: 'SEAT_ASSIGNED',
        channel: 'IN_APP',
        payload: { exam_session_id: 'sess-1', room_label: 'A-101', seat_label: 'B4', session_name: 'Midterm' },
        createdAt: new Date().toISOString(),
        sentAt: null,
        readAt: null,
      },
      {
        id: 'n2',
        eventType: 'STUDENT_DETAINED',
        channel: 'IN_APP',
        payload: { exam_session_id: 'sess-1', quiz_title: 'DBMS Quiz', reason_label: 'Fee dues' },
        createdAt: new Date().toISOString(),
        sentAt: null,
        readAt: null,
      },
    ]);

    renderWithProviders(<StudentNotificationsPage />);

    expect(await screen.findByRole('tab', { name: 'Seats' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Schedule changes' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Permission' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Quizzes' })).not.toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'View seat' })).toHaveAttribute('href', '/student/exams/sess-1');

    await userEvent.click(screen.getByRole('tab', { name: 'Permission' }));
    expect(await screen.findByRole('link', { name: 'View details' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View seat' })).not.toBeInTheDocument();
  });
});
