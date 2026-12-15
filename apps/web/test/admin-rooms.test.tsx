import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  API_BASE_URL,
  setMockRooms,
  setMockRoomSeats,
  setMockAvailabilityBlocks,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
  type MockRoom,
  type MockRoomSeat,
} from './msw/handlers';

let currentRoomId = 'room-1';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ id: currentRoomId }),
}));

import RoomsPage from '@/app/admin/rooms/page';
import RoomDetailPage from '@/app/admin/rooms/[id]/page';

const NOW = '2026-01-01T00:00:00.000Z';

function signInAsAdmin() {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
}

function makeRoom(overrides: Partial<MockRoom> = {}): MockRoom {
  return {
    id: 'room-1',
    building: 'Main Hall',
    floor: 1,
    roomNumber: '101',
    capacity: 30,
    rows: 5,
    columns: 6,
    status: 'ACTIVE',
    accessibilityInfo: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeSeat(overrides: Partial<MockRoomSeat> = {}): MockRoomSeat {
  return {
    id: 'seat-1',
    roomId: 'room-1',
    seatLabel: 'A1',
    rowIndex: 0,
    colIndex: 0,
    isAccessible: false,
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('Rooms list', () => {
  it('loads and lists rooms', async () => {
    signInAsAdmin();
    setMockRooms([makeRoom()]);

    renderWithProviders(<RoomsPage />);

    const row = await screen.findByTestId('room-row');
    expect(within(row).getByText('101')).toBeInTheDocument();
    expect(within(row).getByText('Main Hall')).toBeInTheDocument();
  });

  it('creates a new room', async () => {
    signInAsAdmin();
    setMockRooms([]);

    renderWithProviders(<RoomsPage />);

    expect(await screen.findByTestId('rooms-empty')).toHaveTextContent(/No rooms yet/);
    await userEvent.click(screen.getByRole('button', { name: /add room/i }));

    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/building/i), 'North Wing');
    await userEvent.type(within(dialog).getByLabelText(/^floor/i), '2');
    await userEvent.type(within(dialog).getByLabelText(/room number/i), '202');
    await userEvent.type(within(dialog).getByLabelText(/^capacity/i), '40');
    await userEvent.type(within(dialog).getByLabelText(/^rows/i), '5');
    await userEvent.type(within(dialog).getByLabelText(/^columns/i), '8');

    await userEvent.click(within(dialog).getByRole('button', { name: /^add room$/i }));

    await waitFor(() => expect(within(screen.getByTestId('room-row')).getByText('202')).toBeInTheDocument());
  });

  it('deactivates a room', async () => {
    signInAsAdmin();
    setMockRooms([makeRoom()]);

    renderWithProviders(<RoomsPage />);

    await screen.findByTestId('room-row');
    await userEvent.click(screen.getByRole('button', { name: 'Actions for 101' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Deactivate' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^deactivate$/i }));

    await waitFor(() => expect(within(screen.getByTestId('room-row')).getByText('Inactive')).toBeInTheDocument());
  });
});

describe('Room detail', () => {
  it('shows the seat grid and toggles a seat', async () => {
    signInAsAdmin();
    currentRoomId = 'room-1';
    setMockRooms([makeRoom()]);
    setMockRoomSeats([makeSeat()]);
    setMockAvailabilityBlocks([]);

    renderWithProviders(<RoomDetailPage />);

    expect(await screen.findByRole('heading', { level: 1, name: '101' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Row 1 · Column 1' }));
    await userEvent.click(within(screen.getByTestId('seat-actions')).getByRole('button', { name: 'Damaged' }));

    expect(await screen.findByRole('button', { name: 'Row 1 · Column 1, out of use: Damaged' })).toBeInTheDocument();

    // The reason can be changed, and the seat put back in use.
    await userEvent.click(within(screen.getByTestId('seat-actions')).getByRole('button', { name: 'Under maintenance' }));
    expect(await screen.findByRole('button', { name: 'Row 1 · Column 1, out of use: Maintenance' })).toBeInTheDocument();
    await userEvent.click(within(screen.getByTestId('seat-actions')).getByRole('button', { name: 'Back in use' }));
    expect(await screen.findByRole('button', { name: 'Row 1 · Column 1' })).toBeInTheDocument();
  });

  it('creates an availability block', async () => {
    signInAsAdmin();
    currentRoomId = 'room-1';
    setMockRooms([makeRoom()]);
    setMockRoomSeats([]);
    setMockAvailabilityBlocks([]);

    renderWithProviders(<RoomDetailPage />);

    const card = await screen.findByTestId('blackouts');
    expect(await within(card).findByText('No blackout times coming up.')).toBeInTheDocument();

    await userEvent.type(within(card).getByLabelText(/^date/i), '2099-05-01');
    await userEvent.type(within(card).getByLabelText('Start time'), '09:00');
    await userEvent.type(within(card).getByLabelText('End time'), '11:00');
    await userEvent.selectOptions(within(card).getByLabelText(/reason/i), 'Event');

    await userEvent.click(within(card).getByRole('button', { name: /add blackout/i }));

    await waitFor(() => expect(within(card).getByText('1 scheduled')).toBeInTheDocument());
    expect(within(card).getByRole('listitem')).toHaveTextContent(/Event/);
  });
});
