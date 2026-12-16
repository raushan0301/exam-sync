import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { server } from './msw/server';
import {
  API_BASE_URL,
  FACULTY_USER,
  STUDENT_REFRESH_TOKEN,
  SESSION_TOKENS,
  setMockQuizzes,
  setMockIncidents,
  setMockFaculty,
  setMockInvigilators,
} from './msw/handlers';
import FacultyDashboardPage from '@/app/faculty/dashboard/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/faculty/dashboard',
}));

// Register a faculty session token distinct from the shared STUDENT one.
const FACULTY_ACCESS_TOKEN = 'faculty-dashboard-access-token';
SESSION_TOKENS[FACULTY_ACCESS_TOKEN] = FACULTY_USER;
const NOW = '2026-01-01T00:00:00.000Z';

function signInAsFaculty() {
  setTokens(FACULTY_ACCESS_TOKEN, STUDENT_REFRESH_TOKEN);
  // GET /faculty/me needs a Faculty row whose userId matches FACULTY_USER —
  // the dashboard's Invigilation Duties card resolves it on every render.
  setMockFaculty([
    { id: 'fac-dashboard-1', userId: FACULTY_USER.id, name: 'Dr. Smith', departmentId: 'dept-1', employeeCode: 'DS1', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
  ]);
  setMockInvigilators([]);
}

const quiz = (id: string, title: string, status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED') => ({
  id,
  title,
  status,
  subjectId: 's1',
  createdByFacultyId: FACULTY_USER.id,
  academicYear: '2025-2026',
  semester: 1,
  createdAt: NOW,
  updatedAt: NOW,
});

describe('Faculty dashboard', () => {
  it('greets the faculty by name and shows the four counts', async () => {
    signInAsFaculty();
    setMockQuizzes([quiz('q1', 'Midterm', 'DRAFT'), quiz('q2', 'Final', 'SUBMITTED'), quiz('q3', 'OS Quiz 2', 'REJECTED')]);
    setMockIncidents([
      { id: 'i1', incidentType: 'MISCONDUCT', severity: 'LOW', status: 'OPEN', examSessionId: 'es1', description: 'x', createdAt: NOW },
      { id: 'i2', incidentType: 'MISCONDUCT', severity: 'LOW', status: 'RESOLVED', examSessionId: 'es1', description: 'y', createdAt: NOW },
    ]);

    renderWithProviders(<FacultyDashboardPage />);

    expect(await screen.findByRole('heading', { level: 1, name: /Dr\. Smith/ })).toBeInTheDocument();
    await waitFor(() => {
      const kpis = screen.getAllByTestId('faculty-kpi').map((k) => k.textContent);
      expect(kpis[0]).toContain('1'); // submitted
      expect(kpis[1]).toContain('Rejected · action required');
      expect(kpis[3]).toMatch(/Open incidents reported\s*1/);
    });
  });

  it('stops asking about a rejected quiz once it is in History', async () => {
    signInAsFaculty();
    setMockQuizzes([{ ...quiz('q3', 'OS Quiz 2', 'REJECTED'), archivedAt: NOW }]);
    setMockIncidents([]);

    renderWithProviders(<FacultyDashboardPage />);

    expect(await screen.findByText('Nothing rejected')).toBeInTheDocument();
    expect(screen.queryByText(/Resubmit ‘OS Quiz 2’/)).not.toBeInTheDocument();
  });

  it('lists rejected quizzes and room-share requests under "Needs your attention"', async () => {
    signInAsFaculty();
    setMockQuizzes([quiz('q3', 'OS Quiz 2', 'REJECTED')]);
    setMockIncidents([]);
    server.use(
      http.get(`${API_BASE_URL}/room-shares`, () =>
        HttpResponse.json([
          {
            id: 'rs1',
            status: 'PENDING',
            direction: 'INCOMING',
            room: { id: 'r1', building: 'A', roomNumber: 'A-101', capacity: 80 },
            requesterQuiz: { id: 'qx', title: 'OS Mid' },
            requesterName: 'Dr. Rao',
            ownerQuiz: { id: 'q9', title: 'DBMS' },
            ownerName: 'Dr. Smith',
            seatsRequested: 30,
            shareDate: '2026-12-21T00:00:00.000Z',
            startTime: '10:00',
            endTime: '12:00',
            declineReason: null,
            decidedAt: null,
            createdAt: NOW,
          },
        ]),
      ),
    );

    renderWithProviders(<FacultyDashboardPage />);

    const todos = await screen.findAllByTestId('todo-item');
    expect(todos).toHaveLength(2);
    expect(todos[0]).toHaveTextContent('Resubmit ‘OS Quiz 2’ — rejected by admin');
    expect(screen.getByRole('link', { name: 'Fix & resubmit' })).toHaveAttribute('href', '/faculty/quizzes/q3');
    expect(todos[1]).toHaveTextContent('Respond to room share request from Dr. Rao (A-101, 21 Dec)');
  });

  it('today\'s own exams show their room numbers, or "Not allocated yet" before rooms are booked', async () => {
    signInAsFaculty();
    setMockQuizzes([]);
    setMockIncidents([]);
    const row = (id: string, name: string, roomNumbers: string[]) => ({
      id,
      name,
      sessionDate: `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
      startTime: '1970-01-01T06:15:00.000Z',
      endTime: '1970-01-01T06:25:00.000Z',
      status: 'SEATING_GENERATION',
      subjects: [],
      quizCount: 1,
      roomCount: roomNumbers.length,
      roomNumbers,
      studentCount: 30,
      seatedRooms: 0,
      invigilatedRooms: 0,
      roomsRequested: false,
      pendingRoomRequest: false,
      pendingSuspension: false,
      ownerName: 'Dr. Smith',
    });
    server.use(
      http.get(`${API_BASE_URL}/exam-sessions/board`, ({ request }) =>
        HttpResponse.json({
          summary: { today: 3, todayInProgress: 0, todayNextStart: null, needsAction: 0, waitingOnAdmin: 0, active: 3, completedThisMonth: 0 },
          subjects: [],
          items:
            new URL(request.url).searchParams.get('tab') === 'today'
              ? [row('s1', 'DBMS Exam', ['B-208']), row('s2', 'OS Exam', ['B-208', 'LT-101']), row('s3', 'CN Exam', [])]
              : [],
          next_cursor: null,
        }),
      ),
    );

    renderWithProviders(<FacultyDashboardPage />);

    const cards = await screen.findAllByTestId('today-item');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent(/^Room\s*B-208/);
    expect(cards[1]).toHaveTextContent(/^Rooms\s*B-208\s*LT-101/);
    expect(cards[2]).toHaveTextContent(/^Room\s*—\s*Not allocated yet/);
  });

  it('never calls a past exam "next"; unfinished past exams go last, marked overdue', async () => {
    signInAsFaculty();
    setMockQuizzes([]);
    setMockIncidents([]);
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const row = (id: string, name: string, date: string) => ({
      id,
      name,
      sessionDate: `${date}T00:00:00.000Z`,
      startTime: '1970-01-01T10:00:00.000Z',
      endTime: '1970-01-01T11:00:00.000Z',
      status: 'READY_FOR_FINALIZATION',
      subjects: [],
      quizCount: 1,
      roomCount: 1,
      roomNumbers: ['A-101'],
      studentCount: 30,
      seatedRooms: 1,
      invigilatedRooms: 1,
      roomsRequested: false,
      pendingRoomRequest: false,
      pendingSuspension: false,
      ownerName: 'Dr. Smith',
    });
    server.use(
      http.get(`${API_BASE_URL}/exam-sessions/board`, ({ request }) =>
        HttpResponse.json({
          summary: { today: 0, todayInProgress: 0, todayNextStart: null, needsAction: 0, waitingOnAdmin: 0, active: 2, completedThisMonth: 0 },
          subjects: [],
          items: new URL(request.url).searchParams.get('tab') === 'upcoming' ? [row('old', 'Old Exam', day(-3)), row('new', 'Coming Exam', day(4))] : [],
          next_cursor: null,
        }),
      ),
    );

    renderWithProviders(<FacultyDashboardPage />);

    const items = await screen.findAllByTestId('upcoming-item');
    expect(items[0]).toHaveTextContent('Coming Exam');
    expect(items[0]).not.toHaveTextContent('overdue');
    expect(items[1]).toHaveTextContent(/Old Exam.*overdue/);
    expect(await screen.findByTestId('today-empty')).toHaveTextContent(/next: Coming Exam/);
  });

  it('shows the empty states for a new faculty', async () => {
    signInAsFaculty();
    setMockQuizzes([]);
    setMockIncidents([]);

    renderWithProviders(<FacultyDashboardPage />);

    expect(await screen.findByText('Create your first quiz')).toBeInTheDocument();
    expect(await screen.findByTestId('today-empty')).toHaveTextContent('Nothing scheduled today');
    expect(await screen.findByText('No upcoming exams or duties.')).toBeInTheDocument();
  });

  it('error state renders with a working retry that re-fetches', async () => {
    signInAsFaculty();
    let calls = 0;
    server.use(
      http.get(`${API_BASE_URL}/quizzes`, () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({ message: 'boom' }, { status: 500 });
        }
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );

    renderWithProviders(<FacultyDashboardPage />);

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    screen.getAllByRole('button', { name: /retry/i })[0].click();

    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(screen.getByText('Create your first quiz')).toBeInTheDocument());
  });
});
