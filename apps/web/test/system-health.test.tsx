import { afterEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { DEFAULT_HEALTH_DETAILS, setMockHealthDetails, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN } from './msw/handlers';
import AdminSystemHealthPage from '@/app/admin/system-health/page';

describe('Admin > System health (screen 45)', () => {
  afterEach(() => setMockHealthDetails(DEFAULT_HEALTH_DETAILS));

  it('reports all systems operational with one card per dependency', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    setMockHealthDetails(DEFAULT_HEALTH_DETAILS);
    renderWithProviders(<AdminSystemHealthPage />);

    expect(await screen.findByText('All systems operational')).toBeInTheDocument();
    expect(screen.getByText(/5 of 5 healthy/)).toBeInTheDocument();
    expect(within(screen.getByTestId('health-db')).getByText('12 ms query')).toBeInTheDocument();
    expect(within(screen.getByTestId('health-redis')).getByText('2.1M')).toBeInTheDocument();
    expect(screen.getByText('No failures in the last 7 days.')).toBeInTheDocument();
  });

  it('flags a stuck notification outbox and lists grouped errors', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    setMockHealthDetails({
      ...DEFAULT_HEALTH_DETAILS,
      notifications: {
        pending: 40,
        retrying: 2,
        deadLetter: 1,
        oldestPendingAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
        lastSentAt: null,
      },
      recentErrors: [{ source: 'Notifications', message: 'SMTP connection refused', lastAt: new Date().toISOString(), count: 3, critical: true }],
    });
    renderWithProviders(<AdminSystemHealthPage />);

    expect(await screen.findByText('Running, with warnings')).toBeInTheDocument();
    const card = screen.getByTestId('health-notifications');
    expect(within(card).getByText('Needs attention')).toBeInTheDocument();
    expect(within(card).getByText('42 waiting to send')).toBeInTheDocument();
    expect(within(card).getByText(/worker may not be running/)).toBeInTheDocument();
    const errors = screen.getByTestId('recent-errors');
    expect(within(errors).getByText('SMTP connection refused')).toBeInTheDocument();
    expect(within(errors).getByText('×3')).toBeInTheDocument();
  });

  it('shows a disruption when the database check fails', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    setMockHealthDetails({ ...DEFAULT_HEALTH_DETAILS, database: { status: 'error', latencyMs: 3000, error: 'connect ETIMEDOUT' } as never });
    renderWithProviders(<AdminSystemHealthPage />);

    expect(await screen.findByText('Service disruption')).toBeInTheDocument();
    expect(within(screen.getByTestId('health-db')).getByText('connect ETIMEDOUT')).toBeInTheDocument();
  });

  it('says the API is unreachable when the details call fails', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    setMockHealthDetails(null);
    renderWithProviders(<AdminSystemHealthPage />);

    expect(await screen.findByText('API unreachable')).toBeInTheDocument();
  });
});
