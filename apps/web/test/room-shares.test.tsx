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
  setMockQuizApprovalHistory,
  setMockSubjects,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
  SESSION_TOKENS,
  FACULTY_USER,
  type MockQuiz,
} from './msw/handlers';
import type { RoomShare } from '@/lib/queries/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({}),
}));

import { RoomShareList } from '@/components/room-shares/RoomShareList';
import { QuizDetailView } from '@/components/quiz/QuizDetailView';

const NOW = '2026-01-01T00:00:00.000Z';
const FACULTY_ACCESS_TOKEN = 'faculty-share-token';
SESSION_TOKENS[FACULTY_ACCESS_TOKEN] = FACULTY_USER;

function share(overrides: Partial<RoomShare> = {}): RoomShare {
  return {
    id: 'share-1',
    status: 'PENDING',
    direction: 'INCOMING',
    room: { id: 'room-1', building: 'B', roomNumber: '107', capacity: 60 },
    requesterQuiz: { id: 'quiz-b', title: 'Operating Systems' },
    requesterName: 'Dr. B',
    ownerQuiz: { id: 'quiz-a', title: 'DBMS' },
    ownerName: 'Dr. A',
    seatsRequested: 20,
    shareDate: '2026-03-01T00:00:00.000Z',
    startTime: '09:00:00',
    endTime: '11:00:00',
    declineReason: null,
    decidedAt: null,
    createdAt: NOW,
    ...overrides,
  };
}

describe('Room Share Requests page', () => {
  it('accepts every waiting request with Accept all and reports any that fail', async () => {
    setTokens(FACULTY_ACCESS_TOKEN, 'r');
    let rows: RoomShare[] = [
      share({ id: 'share-1' }),
      share({ id: 'share-2', room: { id: 'room-2', building: 'B', roomNumber: '108', capacity: 60 } }),
      share({ id: 'share-3', room: { id: 'room-3', building: 'B', roomNumber: '109', capacity: 60 } }),
      share({ id: 'share-4', status: 'ACCEPTED' }),
    ];
    const acceptedIds: string[] = [];
    server.use(
      http.get(`${API_BASE_URL}/room-shares`, () => HttpResponse.json(rows)),
      http.post(`${API_BASE_URL}/room-shares/:id/accept`, ({ params }) => {
        if (params.id === 'share-3') {
          return HttpResponse.json({ statusCode: 409, message: 'This request was already closed.' }, { status: 409 });
        }
        acceptedIds.push(params.id as string);
        rows = rows.map((r) => (r.id === params.id ? { ...r, status: 'ACCEPTED' } : r));
        return HttpResponse.json(rows.find((r) => r.id === params.id));
      }),
    );
    const user = userEvent.setup();

    renderWithProviders(<RoomShareList />);

    await user.click(await screen.findByRole('button', { name: 'Accept all (3)' }));
    const list = await screen.findByTestId('accept-all-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Accept all' }));

    expect(await screen.findByText('Accepted 2 requests.')).toBeInTheDocument();
    expect(acceptedIds).toEqual(['share-1', 'share-2']);
    expect(screen.getByText(/1 request could not be accepted — B-109/)).toBeInTheDocument();
  });

  it('lists incoming and outgoing requests and accepts an incoming one', async () => {
    setTokens(FACULTY_ACCESS_TOKEN, 'r');
    let rows: RoomShare[] = [
      share(),
      share({ id: 'share-2', direction: 'OUTGOING', requesterQuiz: { id: 'quiz-c', title: 'Networks' }, ownerName: 'Dr. C' }),
    ];
    let accepted: string | null = null;
    server.use(
      http.get(`${API_BASE_URL}/room-shares`, () => HttpResponse.json(rows)),
      http.post(`${API_BASE_URL}/room-shares/:id/accept`, ({ params }) => {
        accepted = params.id as string;
        rows = rows.map((r) => (r.id === params.id ? { ...r, status: 'ACCEPTED' } : r));
        return HttpResponse.json(rows[0]);
      }),
    );
    const user = userEvent.setup();

    renderWithProviders(<RoomShareList />);

    const incoming = await screen.findByTestId('incoming-shares');
    expect(within(incoming).getByText('Dr. B')).toBeInTheDocument();
    expect(within(incoming).getByText('B-107')).toBeInTheDocument();
    const outgoing = screen.getByTestId('outgoing-shares');
    expect(within(outgoing).getByText('Waiting for Dr. C to agree to share B-107.')).toBeInTheDocument();

    await user.click(within(incoming).getByRole('button', { name: 'Agree to share' }));
    await waitFor(() => expect(accepted).toBe('share-1'));
    expect(await within(screen.getByTestId('incoming-shares')).findByText('Agreed')).toBeInTheDocument();
    // Status filter: "Waiting" hides the agreed request, and an empty filter says so instead of showing nothing.
    await user.click(within(screen.getByRole('group', { name: 'Filter incoming requests' })).getByRole('button', { name: 'Waiting' }));
    expect(screen.queryByTestId('incoming-shares')).not.toBeInTheDocument();
    expect(screen.getByText('No waiting requests.')).toBeInTheDocument();
  });

  it('requires a reason to decline', async () => {
    setTokens(FACULTY_ACCESS_TOKEN, 'r');
    let body: unknown = null;
    server.use(
      http.get(`${API_BASE_URL}/room-shares`, () => HttpResponse.json([share()])),
      http.post(`${API_BASE_URL}/room-shares/:id/decline`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(share({ status: 'DECLINED' }));
      }),
    );
    const user = userEvent.setup();

    renderWithProviders(<RoomShareList />);

    await user.click(await screen.findByRole('button', { name: 'Decline' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Decline' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason/i), 'Practical exam needs the whole room.');
    await user.click(confirm);
    await waitFor(() => expect(body).toEqual({ reason: 'Practical exam needs the whole room.' }));
  });
});

describe('Quiz detail — waiting for another faculty to share', () => {
  function makeQuiz(overrides: Partial<MockQuiz> = {}): MockQuiz {
    return {
      id: 'quiz-b',
      title: 'Operating Systems',
      status: 'SUBMITTED',
      subjectId: 'subj-1',
      createdByFacultyId: 'other-faculty',
      academicYear: '2025-2026',
      semester: 1,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides,
    };
  }

  it('admin sees "Waiting for Dr. A" and Approve is disabled; Reject still works', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    setMockSubjects([]);
    setMockQuizApprovalHistory([]);
    setMockQuizzes([makeQuiz({ roomShares: [share({ direction: 'OUTGOING' })] })]);

    renderWithProviders(<QuizDetailView quizId="quiz-b" role="ADMIN" />);

    expect(await screen.findByTestId('approve-waiting-share')).toHaveTextContent('Waiting for Dr. A');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
    expect(screen.getByText('Waiting for Dr. A to agree to share B-107.')).toBeInTheDocument();
  });

  it('shows the decline reason on the asking quiz', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    setMockSubjects([]);
    setMockQuizApprovalHistory([]);
    setMockQuizzes([
      makeQuiz({ status: 'DRAFT', roomShares: [share({ direction: 'OUTGOING', status: 'DECLINED', declineReason: 'Room is full.' })] }),
    ]);

    renderWithProviders(<QuizDetailView quizId="quiz-b" role="ADMIN" />);

    expect(await screen.findByText('Dr. A declined to share B-107: Room is full.')).toBeInTheDocument();
  });
});
