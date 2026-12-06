import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { SESSION_TOKENS, ADMIN_USER, STUDENT_REFRESH_TOKEN, setMockAuditLogs, setMockDepartments, type MockAuditLogEntry } from './msw/handlers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({}),
}));

import AdminAuditLogPage from '@/app/admin/audit-log/page';

// Inside the page's default "Last 7 days" range.
const NOW = new Date(Date.now() - 3600_000).toISOString();
const ADMIN_TOKEN = 'audit-admin-token';
SESSION_TOKENS[ADMIN_TOKEN] = ADMIN_USER;

function signInAsAdmin() {
  setTokens(ADMIN_TOKEN, STUDENT_REFRESH_TOKEN);
}

function makeAuditEntry(overrides: Partial<MockAuditLogEntry> = {}): MockAuditLogEntry {
  return {
    id: 'audit-1',
    actorId: 'u-admin',
    actorEmail: 'admin@dev.local',
    action: 'UPDATE',
    entityType: 'Quiz',
    entityId: 'quiz-1',
    oldValue: { status: 'DRAFT' },
    newValue: { status: 'SUBMITTED' },
    reason: null,
    requestId: 'req-123',
    academicYear: 2026,
    createdAt: NOW,
    ...overrides,
  };
}

describe('Admin: audit log (screen 44)', () => {
  it('shows actor, role, a derived verb and a one-line summary per event', async () => {
    signInAsAdmin();
    setMockAuditLogs([
      makeAuditEntry({
        id: 'a1',
        actorRoles: ['ADMIN'],
        entityLabel: 'Unit test 1',
        oldValue: { status: 'SUBMITTED' },
        newValue: { status: 'APPROVED' },
      }),
    ]);
    renderWithProviders(<AdminAuditLogPage />);

    const table = await screen.findByTestId('audit-table');
    expect(await within(table).findByText('admin@dev.local')).toBeInTheDocument();
    expect(within(table).getByText('Admin')).toBeInTheDocument();
    expect(within(table).getByText('Approve')).toBeInTheDocument();
    expect(within(table).getByText('Unit test 1')).toBeInTheDocument();
    expect(within(table).getByText('status: Submitted → Approved')).toBeInTheDocument();
  });

  it('filters by entity type and by action', async () => {
    signInAsAdmin();
    setMockAuditLogs([
      makeAuditEntry({ id: 'a1', entityType: 'Quiz', entityLabel: 'Quiz one' }),
      makeAuditEntry({
        id: 'a2',
        entityType: 'Room',
        entityLabel: 'R-101',
        action: 'DEACTIVATE',
        oldValue: { status: 'ACTIVE' },
        newValue: { status: 'INACTIVE' },
      }),
    ]);
    renderWithProviders(<AdminAuditLogPage />);
    const table = await screen.findByTestId('audit-table');
    await within(table).findByText('Quiz one');

    await userEvent.selectOptions(screen.getByLabelText('Entity type'), 'Room');
    await waitFor(() => expect(within(screen.getByTestId('audit-table')).queryByText('Quiz one')).not.toBeInTheDocument());
    expect(within(screen.getByTestId('audit-table')).getByText('R-101')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Entity type'), '');
    await userEvent.selectOptions(screen.getByLabelText('Action'), 'DEACTIVATE');
    await waitFor(() => expect(within(screen.getByTestId('audit-table')).queryByText('Quiz one')).not.toBeInTheDocument());
    expect(within(screen.getByTestId('audit-table')).getByText('Deactivate')).toBeInTheDocument();
  });

  it('shows an empty state when no entries match the filters', async () => {
    signInAsAdmin();
    setMockAuditLogs([]);
    renderWithProviders(<AdminAuditLogPage />);
    expect(await screen.findByText('No audit events match these filters.')).toBeInTheDocument();
  });

  it('loads older events with Load more', async () => {
    signInAsAdmin();
    setMockAuditLogs(Array.from({ length: 60 }, (_, i) => makeAuditEntry({ id: `a${i}`, entityLabel: `Quiz ${i}` })));
    renderWithProviders(<AdminAuditLogPage />);

    expect(await screen.findByText('Showing 50 most recent events')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Showing 60 most recent events')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('opens the field diff and ids in a side panel', async () => {
    signInAsAdmin();
    setMockAuditLogs([makeAuditEntry({ id: 'a1', entityLabel: 'Unit test 1', reason: 'Wrong room' })]);
    renderWithProviders(<AdminAuditLogPage />);

    const table = await screen.findByTestId('audit-table');
    await userEvent.click(await within(table).findByText('Unit test 1'));

    const panel = await screen.findByRole('region', { name: 'Audit event' });
    const diff = within(panel).getByTestId('audit-diff');
    expect(within(diff).getByText('status')).toBeInTheDocument();
    expect(within(diff).getByText('DRAFT')).toBeInTheDocument();
    expect(within(diff).getByText('SUBMITTED')).toBeInTheDocument();
    expect(within(panel).getByText('req-123')).toBeInTheDocument();
    expect(within(panel).getByText('Wrong room')).toBeInTheDocument();
  });

  it('resolves a known FK id (departmentId) in the diff to its readable label', async () => {
    signInAsAdmin();
    setMockDepartments([{ id: 'dept-1', name: 'Computer Science', code: 'CS', status: 'ACTIVE', metadata: null, createdAt: NOW, updatedAt: NOW }]);
    setMockAuditLogs([
      makeAuditEntry({
        id: 'a1',
        entityType: 'Program',
        entityLabel: 'BTCSE',
        action: 'CREATE',
        oldValue: null,
        newValue: { departmentId: 'dept-1' },
      }),
    ]);
    renderWithProviders(<AdminAuditLogPage />);

    await userEvent.click(await within(await screen.findByTestId('audit-table')).findByText('BTCSE'));
    const panel = await screen.findByRole('region', { name: 'Audit event' });
    expect(await within(panel).findByText('CS — Computer Science')).toBeInTheDocument();
  });
});
