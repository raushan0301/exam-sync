import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { SESSION_TOKENS, ADMIN_USER, STUDENT_REFRESH_TOKEN, setMockNotifications, type MockNotification } from './msw/handlers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({}),
}));

import AdminNotificationsPage from '@/app/admin/notifications/page';

const ADMIN_TOKEN = 'notifications-admin-token';
SESSION_TOKENS[ADMIN_TOKEN] = ADMIN_USER;

function signInAsAdmin() {
  setTokens(ADMIN_TOKEN, STUDENT_REFRESH_TOKEN);
}

function makeNotification(overrides: Partial<MockNotification> = {}): MockNotification {
  return {
    id: 'notif-1',
    eventType: 'QUIZ_APPROVED',
    channel: 'IN_APP',
    payload: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    sentAt: '2026-01-01T00:00:01.000Z',
    readAt: null,
    ...overrides,
  };
}

describe('Notifications inbox', () => {
  it('loads and shows unread notifications distinctly, with the unread count on its tab', async () => {
    signInAsAdmin();
    setMockNotifications([
      makeNotification({ id: 'n-unread', eventType: 'QUIZ_APPROVED', readAt: null, payload: { quiz_id: 'q-1', quiz_title: 'OS Quiz 2' } }),
      makeNotification({ id: 'n-read', eventType: 'INCIDENT_CREATED', readAt: '2026-01-01T01:00:00.000Z' }),
    ]);
    renderWithProviders(<AdminNotificationsPage />);

    await screen.findByText(/quiz approved/i);
    expect(screen.getByText(/incident created/i)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /mark as read/i })).toHaveLength(1);
    expect(screen.getByRole('link', { name: /open quiz/i })).toHaveAttribute('href', '/admin/quizzes/q-1');
    expect(await screen.findByRole('tab', { name: 'Unread (1)' })).toBeInTheDocument();
  });

  it('marks a notification as read and updates the UI', async () => {
    signInAsAdmin();
    setMockNotifications([makeNotification({ id: 'n-unread', readAt: null })]);
    renderWithProviders(<AdminNotificationsPage />);

    await screen.findByText(/quiz approved/i);
    await userEvent.click(screen.getByRole('button', { name: /mark as read/i }));

    await waitFor(() => expect(screen.queryByRole('button', { name: /mark as read/i })).not.toBeInTheDocument());
  });

  it('marks everything read at once', async () => {
    signInAsAdmin();
    setMockNotifications([makeNotification({ id: 'a' }), makeNotification({ id: 'b', eventType: 'QUIZ_REJECTED' })]);
    renderWithProviders(<AdminNotificationsPage />);

    await screen.findByText(/quiz rejected/i);
    const markAll = screen.getByRole('button', { name: /mark all as read/i });
    await waitFor(() => expect(markAll).toBeEnabled());
    await userEvent.click(markAll);
    await waitFor(() => expect(screen.queryAllByRole('button', { name: /^mark as read$/i })).toHaveLength(0));
  });

  it('filters by category tab and unread', async () => {
    signInAsAdmin();
    setMockNotifications([
      makeNotification({ id: 'q', eventType: 'QUIZ_APPROVED' }),
      makeNotification({ id: 'r', eventType: 'ROOM_SHARE_REQUESTED', readAt: '2026-01-01T01:00:00.000Z' }),
    ]);
    renderWithProviders(<AdminNotificationsPage />);

    await screen.findByText(/quiz approved/i);
    await userEvent.click(screen.getByRole('tab', { name: 'Rooms' }));
    await waitFor(() => expect(screen.queryByText(/quiz approved/i)).not.toBeInTheDocument());
    expect(screen.getAllByTestId('notification-row')).toHaveLength(1);

    await userEvent.click(screen.getByRole('tab', { name: /^unread/i }));
    expect(await screen.findByText(/quiz approved/i)).toBeInTheDocument();
    expect(screen.getAllByTestId('notification-row')).toHaveLength(1);
  });

  it('shows an empty state with no notifications', async () => {
    signInAsAdmin();
    setMockNotifications([]);
    renderWithProviders(<AdminNotificationsPage />);

    expect(await screen.findByTestId('notifications-empty')).toHaveTextContent(/all caught up/i);
  });
});
