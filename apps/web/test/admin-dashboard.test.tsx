import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { server } from './msw/server';
import { API_BASE_URL, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN, setMockQuizzes, setMockIncidents, setMockSuspensionRequests, setMockRoomRequests } from './msw/handlers';
import AdminDashboardPage from '@/app/admin/dashboard/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/admin/dashboard',
}));

function signInAsAdmin() {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
}

describe('Admin dashboard', () => {
  it('loading state renders skeletons before data resolves', () => {
    signInAsAdmin();
    setMockQuizzes([]);
    setMockIncidents([]);
    renderWithProviders(<AdminDashboardPage />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Exam cell/);
    // The count is a skeleton until the data arrives.
    expect(screen.queryByTestId('kpi-approvals-value')).not.toBeInTheDocument();
  });

  it('success state renders real counts from mocked responses', async () => {
    signInAsAdmin();
    setMockQuizzes([
      {
        id: 'q1',
        title: 'Midterm',
        status: 'SUBMITTED',
        subjectId: 's1',
        createdByFacultyId: 'f1',
        academicYear: '2025-2026',
        semester: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'q2',
        title: 'Final',
        status: 'SUBMITTED',
        subjectId: 's1',
        createdByFacultyId: 'f2',
        academicYear: '2025-2026',
        semester: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    setMockIncidents([
      {
        id: 'i1',
        incidentType: 'CHEATING',
        severity: 'CRITICAL',
        status: 'OPEN',
        examSessionId: 'es1',
        description: 'x',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    renderWithProviders(<AdminDashboardPage />);

    expect(await screen.findByText('Quizzes waiting for approval')).toBeInTheDocument();
    expect(await screen.findByTestId('kpi-approvals-value')).toHaveTextContent('2');
    expect(await screen.findByTestId('kpi-incidents-value')).toHaveTextContent('1');
    expect(within(screen.getByTestId('kpi-incidents')).getByText('1 critical')).toBeInTheDocument();
  });

  it('empty state reads as good news when nothing is waiting', async () => {
    signInAsAdmin();
    setMockQuizzes([]);
    setMockIncidents([]);
    setMockSuspensionRequests([]);
    setMockRoomRequests([]);

    renderWithProviders(<AdminDashboardPage />);

    expect(await screen.findByText('All quiet')).toBeInTheDocument();
    expect(await screen.findByText(/Nothing waiting for you/)).toBeInTheDocument();
  });

  it('error state renders with a working retry that re-fetches', async () => {
    signInAsAdmin();
    let calls = 0;
    server.use(
      http.get(`${API_BASE_URL}/dashboard/admin-summary`, () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({ message: 'boom' }, { status: 500 });
        }
        return HttpResponse.json({
          approvals: { waiting: 0, oldestAt: null }, suspensions: { pending: 0, newestAt: null }, roomRequests: { pending: 0 },
          incidents: { open: 0, bySeverity: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 } }, week: {}, attention: [],
        });
      }),
    );

    renderWithProviders(<AdminDashboardPage />);

    const card = screen.getByTestId('kpi-approvals');
    expect(await within(card).findByText(/Couldn.t load/)).toBeInTheDocument();
    within(card).getByRole('button', { name: /retry/i }).click();

    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(within(card).getByTestId('kpi-approvals-value')).toHaveTextContent('0'));
  });

  it('counts EVERY open incident and pending quiz from the server summary, not a capped page of rows', async () => {
    signInAsAdmin();
    let listCalls = 0;
    server.use(
      http.get(`${API_BASE_URL}/incidents`, () => {
        listCalls += 1;
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
      http.get(`${API_BASE_URL}/quizzes`, () => {
        listCalls += 1;
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    setMockIncidents(
      Array.from({ length: 450 }, (_, i) => ({
        id: `inc-${i}`, incidentType: 'MISCONDUCT', severity: i < 300 ? ('HIGH' as const) : ('LOW' as const), status: 'OPEN' as const,
        examSessionId: 'es1', description: 'x', createdAt: '2026-01-01T00:00:00.000Z',
      })),
    );
    setMockQuizzes(
      Array.from({ length: 230 }, (_, i) => ({
        id: `quiz-${i}`, title: `Q${i}`, status: 'SUBMITTED' as const, subjectId: 's1', createdByFacultyId: 'f1',
        academicYear: '2025-2026', semester: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      })) as never,
    );

    renderWithProviders(<AdminDashboardPage />);

    await waitFor(() => expect(screen.getByTestId('kpi-incidents-value')).toHaveTextContent('450'));
    await waitFor(() => expect(screen.getByTestId('kpi-approvals-value')).toHaveTextContent('230'));
    // The counts come from one summary call: the dashboard no longer downloads every row to count them.
    expect(listCalls).toBe(0);
    setMockIncidents([]);
    setMockQuizzes([]);
  });

  it('shows how many suspension requests are waiting, linking to the review queue', async () => {
    signInAsAdmin();
    setMockQuizzes([]);
    setMockIncidents([]);
    const req = (id: string, status: 'PENDING' | 'APPROVED') => ({
      id, examSessionId: `s-${id}`, requestedByFacultyId: 'f1', reason: 'Venue unavailable for the exam.', status,
      reviewedByAdminId: null, reviewNote: null, reviewedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      examSessionName: `Exam ${id}`, examSessionDate: '2026-03-01', examSessionStartTime: '09:00:00', examSessionEndTime: '10:00:00',
      examSessionStatus: 'ROOM_ALLOCATION', facultyName: 'Dr. Smith', facultyEmployeeCode: 'E001',
    });
    setMockSuspensionRequests([req('a', 'PENDING'), req('b', 'PENDING'), req('c', 'APPROVED')]);

    renderWithProviders(<AdminDashboardPage />);

    const card = await screen.findByTestId('kpi-suspensions');
    expect(within(card).getByText('Suspension requests')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Review' })).toHaveAttribute('href', '/admin/suspension-requests');
    // Only the 2 PENDING ones count; the approved one is history.
    await waitFor(() => expect(within(card).getByTestId('kpi-suspensions-value')).toHaveTextContent('2'));
  });

  it('shows how many requests for more rooms are waiting, linking to the Room Requests queue', async () => {
    signInAsAdmin();
    setMockQuizzes([]);
    setMockIncidents([]);
    setMockSuspensionRequests([]);
    const base = {
      examSessionId: 's1', requestedByFacultyId: 'f1', reason: 'Late additions to the roster.', trigger: 'TOO_MANY_STUDENTS' as const, previousStatus: 'SEATING_GENERATION',
      emptyColumns: null, requestedRoomIds: [], approvedRoomIds: [], reviewedByAdminId: null, reviewNote: null, reviewedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', examSessionName: 'Exam', examSessionDate: '2026-03-01',
      examSessionStartTime: '09:00:00', examSessionEndTime: '10:00:00', examSessionStatus: 'ROOM_ALLOCATION', facultyName: 'Dr. Smith', facultyEmployeeCode: 'E001',
      requestedRooms: [], approvedRoomLabels: [], currentRooms: [], studentsToPlace: 10,
    };
    setMockRoomRequests([
      { ...base, id: 'r1', status: 'PENDING' },
      { ...base, id: 'r2', status: 'PENDING' },
      { ...base, id: 'r3', status: 'APPROVED' },
    ]);

    renderWithProviders(<AdminDashboardPage />);

    const card = await screen.findByTestId('kpi-room-requests');
    expect(within(card).getByRole('link', { name: 'Review' })).toHaveAttribute('href', '/admin/room-requests');
    await waitFor(() => expect(within(card).getByTestId('kpi-room-requests-value')).toHaveTextContent('2')); // only the two PENDING ones count
    setMockRoomRequests([]);
  });
});
