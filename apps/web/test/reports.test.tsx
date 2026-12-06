import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { SESSION_TOKENS, ADMIN_USER, STUDENT_REFRESH_TOKEN, setMockReportJobs, setReportJobShouldFail, setMockExamSessions } from './msw/handlers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({}),
}));

import AdminReportsPage from '@/app/admin/reports/page';

const ADMIN_TOKEN = 'reports-admin-token';
SESSION_TOKENS[ADMIN_TOKEN] = ADMIN_USER;

function signInAsAdmin() {
  setTokens(ADMIN_TOKEN, STUDENT_REFRESH_TOKEN);
}

const VALID_SESSION_ID = '11111111-1111-4111-8111-111111111111';

function seedSessions() {
  setMockExamSessions([
    {
      id: VALID_SESSION_ID,
      name: 'Cyber quiz 1 — Exam',
      sessionDate: '2026-09-22',
      startTime: '17:10',
      endTime: '17:30',
      status: 'IN_PROGRESS',
      createdByAdminId: 'admin-1',
      version: 1,
      quizIds: [],
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
    },
  ]);
}

async function pickSession() {
  await userEvent.click(await screen.findByRole('radio', { name: /Cyber quiz 1/ }));
}

describe('Admin: reports (screen 43)', () => {
  it('generates a report and the Recent reports row moves from queued to a Download link', async () => {
    signInAsAdmin();
    setMockReportJobs({});
    setReportJobShouldFail(false);
    seedSessions();
    renderWithProviders(<AdminReportsPage />);

    await pickSession();
    await userEvent.click(screen.getByRole('radio', { name: /Seating plan/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Excel' }));
    await userEvent.click(screen.getByRole('button', { name: /generate report/i }));

    const table = await screen.findByTestId('recent-reports');
    expect(await within(table).findByText(/Queued|Generating/)).toBeInTheDocument();
    expect(within(table).getByText('Seating plan')).toBeInTheDocument();
    expect(within(table).getByText('XLSX')).toBeInTheDocument();
    await waitFor(() => expect(within(table).getByRole('button', { name: /download/i })).toBeInTheDocument(), { timeout: 12000 });
  }, 15000);

  it('shows the failure reason with a working Retry', async () => {
    signInAsAdmin();
    setMockReportJobs({});
    setReportJobShouldFail(true);
    seedSessions();
    renderWithProviders(<AdminReportsPage />);

    await pickSession();
    await userEvent.click(screen.getByRole('button', { name: /generate report/i }));

    const table = await screen.findByTestId('recent-reports');
    expect(await within(table).findByText(/no attendance records to export/i, {}, { timeout: 12000 })).toBeInTheDocument();
    setReportJobShouldFail(false);
    await userEvent.click(within(table).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(3)); // header + failed + retried
  }, 15000);

  it('marks reports requested by the signed-in admin as (You)', async () => {
    signInAsAdmin();
    setMockReportJobs({
      j1: {
        id: 'j1',
        reportType: 'INCIDENT_REPORT',
        format: 'CSV',
        examSessionId: VALID_SESSION_ID,
        status: 'COMPLETED',
        resultUrl: '/report-jobs/j1/download',
        errorMessage: null,
        pollCount: 3,
        requestedByAdminId: ADMIN_USER.id,
        requestedByEmail: ADMIN_USER.email,
      },
    });
    seedSessions();
    renderWithProviders(<AdminReportsPage />);

    const table = await screen.findByTestId('recent-reports');
    expect(await within(table).findByText(`${ADMIN_USER.email} (You)`)).toBeInTheDocument();
    expect(within(table).getByText('Cyber quiz 1 — Exam')).toBeInTheDocument();
  });

  it('keeps Generate disabled until an exam session is picked', async () => {
    signInAsAdmin();
    setMockReportJobs({});
    seedSessions();
    renderWithProviders(<AdminReportsPage />);

    await screen.findByRole('radio', { name: /Cyber quiz 1/ });
    expect(screen.getByRole('button', { name: /generate report/i })).toBeDisabled();
    await pickSession();
    expect(screen.getByRole('button', { name: /generate report/i })).toBeEnabled();
  });
});
