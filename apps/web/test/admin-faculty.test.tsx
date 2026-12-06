import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  setMockDepartments,
  setMockPrograms,
  setMockBatches,
  setMockSubjects,
  setMockFaculty,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
} from './msw/handlers';
import FacultyPage from '@/app/admin/people/faculty/page';

const DEPT_ID = '11111111-1111-4111-8111-111111111111';
const PROGRAM_ID = '22222222-2222-4222-8222-222222222222';

function signInAsAdmin() {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
}

const NOW = '2026-01-01T00:00:00.000Z';

describe('Admin > People > Faculty', () => {
  it('lists, creates, and reports a 409 on duplicate employee code', async () => {
    signInAsAdmin();
    setMockDepartments([{ id: DEPT_ID, name: 'Computer Science', code: 'CS', status: 'ACTIVE', metadata: null, createdAt: NOW, updatedAt: NOW }]);
    setMockFaculty([
      { id: 'f1', userId: 'u1', name: 'Dr. Mehta', departmentId: DEPT_ID, employeeCode: 'EMP001', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
    ]);
    const user = userEvent.setup();

    renderWithProviders(<FacultyPage />);
    expect(await screen.findByText('Dr. Mehta')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Add faculty' })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Name/i), 'Dr. Iyer');
    await user.type(within(dialog).getByLabelText(/Email/i), 'iyer@example.com');
    await user.selectOptions(within(dialog).getByLabelText(/Department/i), DEPT_ID);
    await user.type(within(dialog).getByLabelText(/Employee Code/i), 'EMP001');
    await user.click(within(dialog).getByRole('button', { name: 'Add faculty' }));

    expect(await within(dialog).findByText(/already exists/i)).toBeInTheDocument();
  });
});

describe('Admin > People > Faculty — side panel', () => {
  it('shows subject chips in the row and the Profile / Teaching / Duties tabs in the panel', async () => {
    signInAsAdmin();
    setMockDepartments([{ id: DEPT_ID, name: 'Computer Science', code: 'CS', status: 'ACTIVE', metadata: null, createdAt: NOW, updatedAt: NOW }]);
    setMockFaculty([
      { id: 'f1', userId: 'u1', name: 'Dr. Mehta', departmentId: DEPT_ID, employeeCode: 'EMP001', status: 'ACTIVE', subjectCodes: ['CS101', 'CS102', 'CS103', 'CS104'], createdAt: NOW, updatedAt: NOW } as never,
    ]);
    const user = userEvent.setup();

    renderWithProviders(<FacultyPage />);
    const row = await screen.findByTestId('faculty-row');
    expect(row).toHaveTextContent('CS101');
    expect(row).toHaveTextContent('+1');

    await user.click(row);
    const panel = await screen.findByRole('region', { name: 'Faculty Dr. Mehta' });
    expect(within(panel).getByTestId('faculty-profile')).toHaveTextContent('CS — Computer Science');
    await user.click(within(panel).getByRole('tab', { name: /Teaching/ }));
    expect(await within(panel).findByTestId('faculty-teaching')).toBeInTheDocument();
    await user.click(within(panel).getByRole('tab', { name: /Duties/ }));
    expect(await within(panel).findByText('No invigilation duties coming up.')).toBeInTheDocument();
  });
});
