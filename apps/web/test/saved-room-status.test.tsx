import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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
  FACULTY_USER,
} from './msw/handlers';
import { RoomPicker, nearestFreeRoom, unavailableRoomText } from '@/components/rooms/RoomPicker';
import { SeatsFreeLine } from '@/components/rooms/SeatsFreeLine';
import type { AvailableRoomOption, SavedRoomStatus } from '@/lib/queries/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({}),
}));

import { QuizDetailView } from '@/components/quiz/QuizDetailView';

const NOW = '2026-01-01T00:00:00.000Z';

const room = (id: string, building: string, floor: number, roomNumber: string, capacity: number): AvailableRoomOption => ({
  roomId: id,
  building,
  floor,
  roomNumber,
  capacity,
});

const saved = (overrides: Partial<SavedRoomStatus>): SavedRoomStatus => ({
  roomId: 'b107',
  building: 'B',
  floor: 1,
  roomNumber: '107',
  state: 'OK',
  fullSeats: 42,
  freeSeats: 42,
  heldBy: [],
  ...overrides,
});

describe('saved rooms in the room picker', () => {
  it('names a room that vanished and why', () => {
    render(
      <RoomPicker
        allRooms={[room('b108', 'B', 1, '108', 40)]}
        totalStudents={30}
        roomIds={['b107']}
        onChangeRoomIds={vi.fn()}
        backupRoomId=""
        onChangeBackupRoomId={vi.fn()}
        savedRooms={[saved({ state: 'FULL', freeSeats: 0, heldBy: [{ quizTitle: 'DBMS Quiz', seats: 42 }] })]}
      />,
    );
    expect(screen.getByTestId('unavailable-room')).toHaveTextContent(
      'B-107 — every seat is now used by other exams (42 used by DBMS Quiz) — untick to remove it',
    );
  });

  it('words every reason', () => {
    expect(unavailableRoomText(saved({ state: 'BLOCKED', reason: 'Projector repair' }))).toBe('B-107 — blocked at this time: Projector repair');
    expect(unavailableRoomText(saved({ state: 'INACTIVE' }))).toBe('B-107 — taken out of use by the admin');
    expect(unavailableRoomText(undefined)).toBe('A room that is no longer available at this time');
  });

  it('warns about a saved room that shrank and offers the nearest free room', async () => {
    const onChange = vi.fn();
    render(
      <RoomPicker
        allRooms={[room('b107', 'B', 1, '107', 3), room('c101', 'C', 0, '101', 60), room('b201', 'B', 2, '201', 40), room('b108', 'B', 1, '108', 20)]}
        totalStudents={40}
        roomIds={['b107']}
        onChangeRoomIds={onChange}
        backupRoomId=""
        onChangeBackupRoomId={vi.fn()}
        savedRooms={[saved({ state: 'SHARED', freeSeats: 3, heldBy: [{ quizTitle: 'DBMS Quiz', seats: 39 }] })]}
      />,
    );
    expect(screen.getByTestId('shrunk-room')).toHaveTextContent('B-107 — only 3 of its 42 seats are free (39 used by DBMS Quiz).');
    expect(screen.getByText(/some of your rooms now have fewer free seats/)).toBeInTheDocument();
    // 37 more seats needed: same building, same floor first (B-108, only 20), so it is offered even though it is smaller.
    const button = screen.getByTestId('add-nearest-room');
    expect(button).toHaveTextContent('Add nearest free room: B-108 (20 seats)');
    await userEvent.click(button);
    expect(onChange).toHaveBeenCalledWith(['b107', 'b108']);
  });

  it('picks the smallest room that covers the shortfall among the closest ones', () => {
    const candidates = [room('b108', 'B', 1, '108', 50), room('b109', 'B', 1, '109', 38), room('b110', 'B', 1, '110', 20), room('c1', 'C', 1, '1', 38)];
    expect(nearestFreeRoom(candidates, { building: 'B', floor: 1 }, 37)?.roomId).toBe('b109');
    expect(nearestFreeRoom([], { building: 'B', floor: 1 }, 10)).toBeUndefined();
  });
});

describe('admin: seats free in a requested room', () => {
  it('shows "N of M seats free" only when other exams use some seats', () => {
    const { rerender } = render(<SeatsFreeLine row={{ fullSeats: 42, freeSeats: 3 }} />);
    expect(screen.getByTestId('seats-free')).toHaveTextContent('3 of 42 seats free at this time — other exams use 39.');
    rerender(<SeatsFreeLine row={{ fullSeats: 42, freeSeats: 42 }} />);
    expect(screen.queryByTestId('seats-free')).not.toBeInTheDocument();
  });
});

describe('quiz room request: saving is blocked while an unavailable room is still in it', () => {
  it('disables Update Room Request until the dead room is unticked', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    setMockSubjects([]);
    setMockQuizApprovalHistory([]);
    setMockQuizzes([
      {
        id: 'q-dead',
        title: 'Midterm',
        status: 'DRAFT',
        subjectId: 'subj',
        createdByFacultyId: FACULTY_USER.id,
        studentCount: 30,
        durationMinutes: 60,
        preferredDate: '2026-02-01',
        preferredTime: '10:00:00',
        academicYear: '2025-2026',
        semester: 1,
        requestedRoomIds: ['b107', 'b108'],
        emptyColumnsPlanned: false,
        version: 1,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
    const b108 = { roomId: 'b108', building: 'B', floor: 1, roomNumber: '108', capacity: 40 };
    server.use(
      http.get(`${API_BASE_URL}/quizzes/:id/rooms/suggest`, () =>
        HttpResponse.json({
          totalStudents: 30,
          emptyColumns: false,
          shortfall: false,
          availableRoomCount: 1,
          strategies: [
            { strategy: 'FEWEST_ROOMS', label: 'Fewest Classes', description: '', roomCount: 1, totalCapacity: 40, utilizationPercent: 75, rooms: [{ ...b108, allocated: 30 }], location: 'Building B · floor 1', spansBuildings: false },
          ],
          allRooms: [b108],
          savedRooms: [
            { roomId: 'b107', building: 'B', floor: 1, roomNumber: '107', state: 'BLOCKED', fullSeats: 42, freeSeats: 0, heldBy: [], reason: 'Exam hall painting' },
            { roomId: 'b108', building: 'B', floor: 1, roomNumber: '108', state: 'OK', fullSeats: 40, freeSeats: 40, heldBy: [] },
          ],
        }),
      ),
    );
    const user = userEvent.setup();

    renderWithProviders(<QuizDetailView quizId="q-dead" role="FACULTY" />);

    const dead = await screen.findByTestId('unavailable-room');
    expect(dead).toHaveTextContent('B-107 — blocked at this time: Exam hall painting');
    expect(screen.getByText('Remove the unavailable room first')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /update room request/i })).toBeDisabled();
    // Untick the dead room: the request becomes savable again.
    await user.click(screen.getByRole('checkbox', { name: /B-107 — blocked/ }));
    await waitFor(() => expect(screen.queryByText('Remove the unavailable room first')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /update room request/i })).toBeEnabled();
  });
});
