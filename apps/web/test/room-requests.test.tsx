import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { server } from './msw/server';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  API_BASE_URL,
  setMockExamSessions,
  setMockExamSessionRooms,
  setMockQuizzes,
  setMockStudents,
  setMockRooms,
  setMockRoomSeats,
  setMockRoster,
  setMockSeatingPlans,
  setMockSeatingAssignments,
  setMockRoomRequests,
  setMockExtraRoomsState,
  defaultExtraRoomsState,
  ROOM_REQUESTS,
  LAST_ROOM_REQUEST_BODY,
  LAST_ROOM_REQUEST_ACTION,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
  ADMIN_USER,
  type MockExamSession,
  type MockQuiz,
  type MockRoom,
  type MockRoomRequest,
  type MockRoomSeat,
} from './msw/handlers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ id: 'session-1' }),
}));
import { ExamSessionDetailView } from '@/components/exam-session/ExamSessionDetailView';
import AdminRoomRequestsPage from '@/app/admin/room-requests/page';

const NOW = '2026-01-01T00:00:00.000Z';

const session = (over: Partial<MockExamSession> = {}): MockExamSession => ({
  id: 'session-1',
  name: 'Midterm Session',
  sessionDate: '2026-03-01',
  startTime: '09:00:00',
  endTime: '11:00:00',
  status: 'SEATING_GENERATION',
  createdByAdminId: ADMIN_USER.id,
  version: 1,
  quizIds: ['quiz-1'],
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const quiz = (): MockQuiz => ({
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
});

const room = (): MockRoom => ({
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
});

const seats = (roomId: string): MockRoomSeat[] =>
  [0, 1].flatMap((r) =>
    [0, 1].map((c) => ({ id: `seat-${r}-${c}`, roomId, seatLabel: `${String.fromCharCode(65 + r)}${c + 1}`, rowIndex: r, colIndex: c, isAccessible: false, isActive: true, createdAt: NOW, updatedAt: NOW })),
  );

const request = (over: Partial<MockRoomRequest> = {}): MockRoomRequest => ({
  id: 'req-1',
  examSessionId: 'session-1',
  requestedByFacultyId: 'fac-1',
  reason: 'Late additions to the roster; the open rooms cannot seat everyone.',
  trigger: 'TOO_MANY_STUDENTS',
  status: 'PENDING',
  previousStatus: 'SEATING_GENERATION',
  requestedRoomIds: ['room-x'],
  approvedRoomIds: [],
  reviewedByAdminId: null,
  reviewNote: null,
  reviewedAt: null,
  createdAt: '2026-02-01T10:00:00.000Z',
  updatedAt: NOW,
  examSessionName: 'Midterm Session',
  examSessionDate: '2026-03-01',
  examSessionStartTime: '09:00:00',
  examSessionEndTime: '11:00:00',
  examSessionStatus: 'ROOM_ALLOCATION',
  facultyName: 'Jaskirat Singh',
  facultyEmployeeCode: 'FAC001',
  requestedRooms: [{ roomId: 'room-x', label: 'B-201', capacity: 20, freeSeats: 20, available: true }],
  approvedRoomLabels: [],
  currentRooms: [
    { roomId: 'room-1', label: 'A-101', allocated: 10, finalized: true },
    { roomId: 'room-2', label: 'A-102', allocated: 30, finalized: false },
  ],
  studentsToPlace: 30,
  ...over,
});

function setUp(sessionOver: Partial<MockExamSession> = {}) {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
  setMockExamSessions([session(sessionOver)]);
  setMockQuizzes([quiz()]);
  setMockRooms([room()]);
  setMockExamSessionRooms([{ ...room(), allocatedCapacity: 4 }]);
  setMockRoomSeats(seats('room-1'));
  setMockStudents([]);
  setMockRoster([]);
  setMockSeatingPlans([]);
  setMockSeatingAssignments([]);
  setMockRoomRequests([]);
  setMockExtraRoomsState({});
}

beforeEach(() => {
  setMockRoomRequests([]);
  setMockExtraRoomsState({});
});

describe('Faculty: request more rooms from the seating step', () => {
  it('offers the button, explains the shortfall, preselects the nearest free room, and sends the request', async () => {
    setUp();
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await userEvent.click((await screen.findAllByRole('button', { name: /^request more rooms$/i }))[0]);
    const dialog = await screen.findByRole('dialog', { name: /request more rooms/i });

    expect(within(dialog).queryByText(/column empty/i)).not.toBeInTheDocument();

    expect(await within(dialog).findByTestId('shortfall')).toHaveTextContent('30 students to place and only 20 seats in the open rooms — about 10 more are needed.');
    expect(within(dialog).getByText(/Building B · floor 0/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Room 201 \(20 free seats\)/)).toBeChecked();

    const send = within(dialog).getByRole('button', { name: /send request/i });
    expect(send).toBeDisabled(); // a reason of at least 10 characters is required
    await userEvent.type(within(dialog).getByLabelText(/why are more rooms needed/i), 'Late additions to the roster.');
    await userEvent.click(send);

    await waitFor(() => expect(LAST_ROOM_REQUEST_BODY).toMatchObject({ room_ids: ['room-x'], reason: 'Late additions to the roster.' }));
    // The session goes back to the Rooms step and seating is paused.
    expect(await screen.findByTestId('room-request-pending')).toHaveTextContent(/More rooms requested — seating is paused/i);
    expect(screen.getAllByText(/Seating is paused/i).length).toBeGreaterThan(0);
    for (const generate of screen.queryAllByRole('button', { name: /generate seating/i })) expect(generate).toBeDisabled(); // nothing can be generated meanwhile
  });

  it('withdrawing the request puts the session straight back to seating', async () => {
    setUp({ status: 'ROOM_ALLOCATION' });
    setMockRoomRequests([request()]);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByTestId('room-request-pending');
    expect(screen.getByText(/Locked for you/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^withdraw request$/i }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^withdraw request$/i }));

    await waitFor(() => expect(LAST_ROOM_REQUEST_ACTION).toMatchObject({ action: 'cancel', id: 'req-1' }));
    await waitFor(() => expect(screen.queryByTestId('room-request-pending')).not.toBeInTheDocument());
  });

  it('after a decline, shows the admin\'s reason and seating carries on', async () => {
    setUp();
    setMockRoomRequests([request({ status: 'REJECTED', reviewNote: 'No free room that day.' })]);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    expect(await screen.findByText(/Your request for more rooms was declined/i)).toBeInTheDocument();
    expect(screen.getByText(/No free room that day\./)).toBeInTheDocument();
    expect(screen.queryByTestId('room-request-pending')).not.toBeInTheDocument();
  });

  it('hides the button when more rooms cannot be requested (e.g. every room is finalized)', async () => {
    setUp();
    setMockExtraRoomsState(defaultExtraRoomsState({ canRequest: false, blockedReason: 'Every room\'s seating is already finalized.' }));
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" />);

    await screen.findByRole('heading', { level: 1, name: 'Midterm Session' });
    await screen.findByRole('heading', { name: 'Seating' });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^request more rooms$/i })).not.toBeInTheDocument());
  });

  it('shows the admin a pointer to Room Requests instead of the first-allocation approval screen', async () => {
    setUp({ status: 'ROOM_ALLOCATION' });
    setMockRoomRequests([request()]);
    renderWithProviders(<ExamSessionDetailView sessionId="session-1" role="ADMIN" />);

    const pending = await screen.findByTestId('room-request-pending');
    expect(within(pending).getByRole('link', { name: /room requests/i })).toHaveAttribute('href', '/admin/room-requests');
    expect(within(pending).queryByRole('button', { name: /withdraw/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/pending your approval/i)).not.toBeInTheDocument();
  });
});

describe('Admin: Room Requests queue', () => {
  it('does not say nothing is waiting until both lists have loaded', async () => {
    setUp();
    setMockRoomRequests([]);
    server.use(
      http.get(`${API_BASE_URL}/exam-sessions/board`, async () => {
        await delay(400);
        return HttpResponse.json({
          summary: { today: 0, todayInProgress: 0, todayNextStart: null, needsAction: 0, waitingOnAdmin: 0, active: 0, completedThisMonth: 0 },
          subjects: [],
          items: [],
          next_cursor: null,
        });
      }),
    );
    renderWithProviders(<AdminRoomRequestsPage />);

    await screen.findByTestId('room-requests-loading');
    await new Promise((r) => setTimeout(r, 200)); // the extra-room list has answered by now; the board has not
    expect(screen.queryByText(/No requests waiting/)).not.toBeInTheDocument();
    expect(await screen.findByText(/No requests waiting for review/)).toBeInTheDocument();
  });

  it('says so when the new-session requests could not be loaded', async () => {
    setUp();
    setMockRoomRequests([]);
    server.use(http.get(`${API_BASE_URL}/exam-sessions/board`, () => HttpResponse.json({ message: 'x' }, { status: 500 })));
    renderWithProviders(<AdminRoomRequestsPage />);

    expect(await screen.findByText(/Couldn't load room requests/, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText(/No requests waiting/)).not.toBeInTheDocument();
  });

  it('lists pending requests and opens the review with finalized rooms marked untouched and the others marked for re-split', async () => {
    setUp();
    setMockRoomRequests([request(), request({ id: 'req-2', status: 'APPROVED', examSessionName: 'Old exam' })]);
    renderWithProviders(<AdminRoomRequestsPage />);

    expect(await screen.findByText('Midterm Session')).toBeInTheDocument();
    expect(screen.queryByText('Old exam')).not.toBeInTheDocument(); // Pending tab by default
    await userEvent.click(screen.getByTestId('room-request-row'));

    const drawer = await screen.findByRole('region', { name: 'Room request' });
    expect(await within(drawer).findByText(/Late additions to the roster/)).toBeInTheDocument();
    const current = within(drawer).getByTestId('current-rooms');
    expect(within(current).getByText('Finalized — untouched')).toBeInTheDocument();
    expect(within(current).getByText('Will be re-split')).toBeInTheDocument();
    expect(within(drawer).getByText(/re-splits the 30 students of rooms that are not finalized/i)).toBeInTheDocument();
  });

  it('approves with the asked-for rooms by default, or with the admin\'s change, and sends the note', async () => {
    setUp();
    setMockRoomRequests([request()]);
    renderWithProviders(<AdminRoomRequestsPage />);
    await userEvent.click(await screen.findByTestId('room-request-row'));
    const drawer = await screen.findByRole('region', { name: 'Room request' });

    await userEvent.click(await within(drawer).findByLabelText(/^201 \(20 free seats\)/)); // untick the asked-for room…
    await userEvent.click(await within(drawer).findByRole('button', { name: /swap in another free room/i })); // …and swap in another
    await userEvent.click(await screen.findByRole('option', { name: /room 410/i }));
    await userEvent.type(within(drawer).getByLabelText(/note to the faculty/i), 'Swapped for a bigger room.');
    await userEvent.click(within(drawer).getByRole('button', { name: /approve and add rooms/i }));

    await waitFor(() => expect(LAST_ROOM_REQUEST_ACTION).toMatchObject({ action: 'approve', id: 'req-1' }));
    expect(LAST_ROOM_REQUEST_ACTION?.body).toMatchObject({ room_ids: ['room-z'], note: 'Swapped for a bigger room.' });
    await waitFor(() => expect(ROOM_REQUESTS[0].status).toBe('APPROVED'));
  });

  it('All shows first requests that were already answered, with the rooms given; a tab asks for its own status', async () => {
    setUp();
    const asked: (string | null)[] = [];
    server.use(
      http.get(`${API_BASE_URL}/room-requests/first`, ({ request: r }) => {
        const status = new URL(r.url).searchParams.get('status');
        asked.push(status);
        const row = {
          id: 'a1', examSessionId: 'session-9', examSessionName: 'DMS Quiz — Exam', examSessionDate: '2026-12-17T00:00:00.000Z',
          examSessionStartTime: '1970-01-01T13:00:00.000Z', examSessionEndTime: '1970-01-01T13:15:00.000Z', facultyName: 'Jaskirat Singh',
          status: 'APPROVED', requestedRooms: ['LP-105'], approvedRooms: ['LT-101'], note: null, requestedAt: NOW, decidedAt: NOW,
        };
        return HttpResponse.json({ items: status === 'REJECTED' ? [] : [row], next_cursor: null });
      }),
    );
    renderWithProviders(<AdminRoomRequestsPage />);
    expect(await screen.findByText(/No requests waiting for review/)).toBeInTheDocument();
    expect(asked).toEqual([]); // Pending never asks for answered ones

    await userEvent.click(screen.getByRole('tab', { name: 'All' }));
    const row = await screen.findByTestId('answered-first-request-row');
    expect(within(row).getByRole('link', { name: 'DMS Quiz — Exam' })).toHaveAttribute('href', '/admin/exam-sessions/session-9');
    expect(row).toHaveTextContent(/LP-105.*LT-101.*Approved/);
    expect(screen.queryByText('No room requests here.')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Declined' }));
    expect(await screen.findByText('No room requests here.')).toBeInTheDocument();
    expect(asked).toEqual([null, 'REJECTED']);
  });

  it('declining needs a note, and the note is sent', async () => {
    setUp();
    setMockRoomRequests([request()]);
    renderWithProviders(<AdminRoomRequestsPage />);
    await userEvent.click(await screen.findByTestId('room-request-row'));
    const drawer = await screen.findByRole('region', { name: 'Room request' });

    await userEvent.click(await within(drawer).findByRole('button', { name: /^decline/i }));
    const modal = await screen.findByRole('dialog', { name: /decline room request/i });
    const decline = within(modal).getByRole('button', { name: /decline request/i });
    expect(decline).toBeDisabled();
    await userEvent.type(within(modal).getByLabelText(/note to the faculty/i), 'No free room that day.');
    await userEvent.click(decline);

    await waitFor(() => expect(LAST_ROOM_REQUEST_ACTION).toMatchObject({ action: 'reject', body: { note: 'No free room that day.' } }));
  });
});
