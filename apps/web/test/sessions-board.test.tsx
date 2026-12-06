import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { server } from './msw/server';
import { API_BASE_URL, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN } from './msw/handlers';
import type { ExamSessionBoard, ExamSessionBoardRow } from '@/lib/queries/types';

const replace = vi.fn();
const push = vi.fn();
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => '/faculty/exam-sessions',
  useSearchParams: () => search,
}));
import { SessionsBoard, rowNextStep } from '@/components/exam-session/SessionsBoard';

const row = (over: Partial<ExamSessionBoardRow> = {}): ExamSessionBoardRow => ({
  id: 's1',
  name: 'Mid-Term CSE Sem 5',
  sessionDate: '2027-01-14T00:00:00.000Z',
  startTime: '1970-01-01T10:00:00.000Z',
  endTime: '1970-01-01T12:00:00.000Z',
  status: 'SEATING_GENERATION',
  subjects: [
    { id: 'sub-1', code: 'CS301', name: 'DBMS' },
    { id: 'sub-2', code: 'CS302', name: 'Computer Networks' },
  ],
  quizCount: 2,
  roomCount: 3,
  studentCount: 182,
  seatedRooms: 2,
  invigilatedRooms: 3,
  roomsRequested: false,
  pendingRoomRequest: false,
  pendingSuspension: false,
  ownerName: 'Dr. Priya Menon',
  ...over,
});

const boardOf = (items: ExamSessionBoardRow[]): ExamSessionBoard => ({
  summary: { today: 2, todayInProgress: 1, todayNextStart: '14:30', needsAction: 3, waitingOnAdmin: 2, active: 9, completedThisMonth: 14 },
  subjects: [{ id: 'sub-1', code: 'CS301', name: 'DBMS' }],
  items,
  next_cursor: null,
});

let requests: URL[] = [];
function serve(board: ExamSessionBoard) {
  server.use(
    http.get(`${API_BASE_URL}/exam-sessions/board`, ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json(board);
    }),
  );
}

beforeEach(() => {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
  replace.mockReset();
  push.mockReset();
  search = new URLSearchParams();
  requests = [];
});

describe('Exam Sessions list (SessionsBoard)', () => {
  it('shows the faculty summary, subjects, counts and a next-step link into the right section', async () => {
    serve(boardOf([row()]));
    renderWithProviders(<SessionsBoard role="FACULTY" basePath="/faculty/exam-sessions" />);

    const link = await screen.findByRole('link', { name: 'Mid-Term CSE Sem 5' });
    expect(link).toHaveAttribute('href', '/faculty/exam-sessions/s1');
    const tableRow = link.closest('tr')!;
    expect(within(tableRow).getByText('DBMS')).toBeInTheDocument();
    expect(within(tableRow).getByText('Computer Networks')).toBeInTheDocument();
    expect(within(tableRow).getByText('3 rooms')).toBeInTheDocument();
    expect(within(tableRow).getByText('182')).toBeInTheDocument();
    expect(within(tableRow).getByText('4/9')).toBeInTheDocument();
    expect(within(tableRow).getByRole('link', { name: 'Generate seating' })).toHaveAttribute('href', '/faculty/exam-sessions/s1#section-seating');

    expect(screen.getByText('Next: 2:30 PM')).toBeInTheDocument();
    expect(screen.getByText('Waiting on admin')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New exam session/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Faculty' })).not.toBeInTheDocument();
    expect(requests[0].searchParams.get('tab')).toBe('upcoming');
  });

  it('gives admin a Faculty column, flags rows waiting on their approval and has no create button', async () => {
    serve(boardOf([row({ status: 'ROOM_ALLOCATION', roomsRequested: true, roomCount: 0, seatedRooms: 0, invigilatedRooms: 0 })]));
    renderWithProviders(<SessionsBoard role="ADMIN" basePath="/admin/exam-sessions" />);

    const link = await screen.findByRole('link', { name: 'Mid-Term CSE Sem 5' });
    const tableRow = link.closest('tr')!;
    expect(screen.getByRole('columnheader', { name: 'Faculty' })).toBeInTheDocument();
    expect(within(tableRow).getByText('Dr. Priya Menon')).toBeInTheDocument();
    expect(within(tableRow).getByText('Pending your approval')).toBeInTheDocument();
    expect(within(tableRow).getByRole('link', { name: 'Review rooms' })).toHaveAttribute('href', '/admin/exam-sessions/s1#section-rooms');
    expect(screen.getByText('Pending your approval', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New exam session/ })).not.toBeInTheDocument();
  });

  it('switches tabs through the URL and sends search text to the API', async () => {
    serve(boardOf([row()]));
    const user = userEvent.setup();
    renderWithProviders(<SessionsBoard role="FACULTY" basePath="/faculty/exam-sessions" />);
    await screen.findByRole('link', { name: 'Mid-Term CSE Sem 5' });

    await user.click(screen.getByRole('tab', { name: /Needs action/ }));
    expect(replace).toHaveBeenCalledWith('/faculty/exam-sessions?tab=needs_action', { scroll: false });

    await user.type(screen.getByRole('searchbox', { name: 'Search sessions or subjects' }), 'dbms');
    await waitFor(() => expect(requests.some((u) => u.searchParams.get('q') === 'dbms')).toBe(true));
  });

  it('shows an empty state with a create button when there are no sessions', async () => {
    serve(boardOf([]));
    renderWithProviders(<SessionsBoard role="FACULTY" basePath="/faculty/exam-sessions" />);
    expect(await screen.findByText('No exam sessions yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create your first exam session/ })).toBeInTheDocument();
  });
});

describe('rowNextStep', () => {
  const base = '/faculty/exam-sessions';
  it('follows the lifecycle from the faculty side', () => {
    expect(rowNextStep(row({ status: 'DRAFT', quizCount: 0 }), 'FACULTY', base).label).toBe('Attach quiz');
    expect(rowNextStep(row({ status: 'ASSIGNING_STUDENTS', studentCount: 0 }), 'FACULTY', base).label).toBe('Add students');
    expect(rowNextStep(row({ status: 'ROOM_ALLOCATION' }), 'FACULTY', base).label).toBe('Request rooms');
    expect(rowNextStep(row({ status: 'ROOM_ALLOCATION', roomsRequested: true }), 'FACULTY', base)).toEqual({ label: 'Waiting on admin for rooms' });
    expect(rowNextStep(row({ seatedRooms: 3, invigilatedRooms: 2 }), 'FACULTY', base).label).toBe('Assign invigilator');
    expect(rowNextStep(row({ status: 'IN_PROGRESS' }), 'FACULTY', base).label).toBe('Mark attendance');
    expect(rowNextStep(row({ status: 'CANCELLED' }), 'FACULTY', base)).toEqual({ label: '—' });
  });

  it('sends admin to the review queues for pending requests', () => {
    expect(rowNextStep(row({ pendingSuspension: true }), 'ADMIN', '/admin/exam-sessions')).toEqual({
      label: 'Review suspension',
      href: '/admin/suspension-requests',
    });
    expect(rowNextStep(row({ pendingRoomRequest: true }), 'ADMIN', '/admin/exam-sessions').href).toBe('/admin/room-requests');
    expect(rowNextStep(row(), 'ADMIN', '/admin/exam-sessions')).toEqual({ label: 'Waiting on faculty' });
  });
});
