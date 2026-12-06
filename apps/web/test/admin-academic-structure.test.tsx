import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { setMockBatches, setMockDepartments, setMockPrograms, setMockSubjects, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN } from './msw/handlers';
import AcademicStructurePage from '@/app/admin/academic-structure/page';

const NOW = '2026-01-01T00:00:00.000Z';
const DEPT_ID = '11111111-1111-4111-8111-111111111111';
const PROGRAM_ID = '22222222-2222-4222-8222-222222222222';
const CS = { id: DEPT_ID, name: 'Computer Science', code: 'CS', status: 'ACTIVE' as const, metadata: null, createdAt: NOW, updatedAt: NOW };
const BTCSE = { id: PROGRAM_ID, departmentId: DEPT_ID, name: 'B.Tech CSE', code: 'BTCSE', status: 'ACTIVE' as const, createdAt: NOW, updatedAt: NOW };

function signInAsAdmin() {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
}

function seed() {
  setMockDepartments([CS]);
  setMockPrograms([BTCSE]);
  setMockBatches([]);
  setMockSubjects([]);
}

async function openTab(name: RegExp) {
  await userEvent.click(await screen.findByRole('tab', { name }));
}

describe('Admin > Academic structure (screen 42)', () => {
  it('lists departments with tab counts', async () => {
    signInAsAdmin();
    seed();
    renderWithProviders(<AcademicStructurePage />);

    expect(await screen.findByText('Computer Science')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Departments\s*1/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Programs\s*1/ })).toBeInTheDocument();
  });

  it('adds a department from the side panel', async () => {
    signInAsAdmin();
    seed();
    const user = userEvent.setup();
    renderWithProviders(<AcademicStructurePage />);
    await screen.findByText('Computer Science');

    await user.click(screen.getByRole('button', { name: /Add department/ }));
    const panel = await screen.findByRole('region', { name: 'Add department' });
    const save = within(panel).getByRole('button', { name: 'Add department' });
    expect(save).toBeDisabled(); // code and name are required
    await user.type(within(panel).getByLabelText('Code'), 'MATH');
    await user.type(within(panel).getByLabelText('Name'), 'Mathematics');
    await user.click(save);

    expect(await screen.findByRole('cell', { name: 'Mathematics' })).toBeInTheDocument();
  });

  it('edits a department and shows a 409 when the code is taken', async () => {
    signInAsAdmin();
    setMockDepartments([CS, { ...CS, id: 'd2', code: 'EE', name: 'Electrical' }]);
    setMockPrograms([]);
    const user = userEvent.setup();
    renderWithProviders(<AcademicStructurePage />);

    await user.click(await screen.findByRole('button', { name: 'Edit EE' }));
    const panel = await screen.findByRole('region', { name: /Edit department · EE/ });
    await user.clear(within(panel).getByLabelText('Code'));
    await user.type(within(panel).getByLabelText('Code'), 'CS');
    await user.click(within(panel).getByRole('button', { name: 'Save changes' }));
    expect(await within(panel).findByText(/already exists/i)).toBeInTheDocument();

    await user.clear(within(panel).getByLabelText('Code'));
    await user.type(within(panel).getByLabelText('Code'), 'EEE');
    await user.clear(within(panel).getByLabelText('Name'));
    await user.type(within(panel).getByLabelText('Name'), 'Electrical Engineering');
    await user.click(within(panel).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('cell', { name: 'Electrical Engineering' })).toBeInTheDocument();
  });

  it('deactivates a department after confirmation', async () => {
    signInAsAdmin();
    seed();
    const user = userEvent.setup();
    renderWithProviders(<AcademicStructurePage />);

    await user.click(await screen.findByRole('button', { name: 'Edit CS' }));
    const panel = await screen.findByRole('region', { name: /Edit department · CS/ });
    await user.click(within(panel).getByRole('button', { name: 'Deactivate…' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Nothing is deleted/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await within(screen.getByTestId('academic-departments')).findByText('Inactive')).toBeInTheDocument();
  });

  it('creates a program and reports a duplicate code', async () => {
    signInAsAdmin();
    seed();
    const user = userEvent.setup();
    renderWithProviders(<AcademicStructurePage />);
    await openTab(/Programs/);
    expect(await screen.findByText('B.Tech CSE')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Add program/ }));
    const panel = await screen.findByRole('region', { name: 'Add program' });
    await user.selectOptions(within(panel).getByLabelText('Department'), DEPT_ID);
    await user.type(within(panel).getByLabelText('Code'), 'BTCSE');
    await user.type(within(panel).getByLabelText('Name'), 'B.Tech ECE');
    await user.click(within(panel).getByRole('button', { name: 'Add program' }));
    expect(await within(panel).findByText(/already exists/i)).toBeInTheDocument();

    await user.clear(within(panel).getByLabelText('Code'));
    await user.type(within(panel).getByLabelText('Code'), 'BTECE');
    await user.click(within(panel).getByRole('button', { name: 'Add program' }));
    expect(await screen.findByRole('cell', { name: 'B.Tech ECE' })).toBeInTheDocument();
  });

  it('creates a batch under a program', async () => {
    signInAsAdmin();
    seed();
    const user = userEvent.setup();
    renderWithProviders(<AcademicStructurePage />);
    await openTab(/Batches/);
    expect(await screen.findByText('No batches yet.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Add batch/ }));
    const panel = await screen.findByRole('region', { name: 'Add batch' });
    await user.selectOptions(within(panel).getByLabelText('Program'), PROGRAM_ID);
    await user.type(within(panel).getByLabelText('Year'), '2026');
    await user.type(within(panel).getByLabelText('Section'), 'A');
    await user.type(within(panel).getByLabelText('Subsection'), 'A1');
    await user.click(within(panel).getByRole('button', { name: 'Add batch' }));

    expect(await screen.findByRole('cell', { name: '2026 · A · A1' })).toBeInTheDocument();
  });

  it('shows an inactive subject (is_active false) as Inactive, and the status filter narrows the list', async () => {
    signInAsAdmin();
    seed();
    setMockSubjects([
      {
        id: 's1',
        departmentId: DEPT_ID,
        programId: null,
        code: 'CS101',
        name: 'Data Structures',
        credits: 4,
        isActive: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 's2',
        departmentId: DEPT_ID,
        programId: PROGRAM_ID,
        code: 'CS102',
        name: 'Algorithms',
        credits: 4,
        isActive: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
    const user = userEvent.setup();
    renderWithProviders(<AcademicStructurePage />);
    await openTab(/Subjects/);

    const table = await screen.findByTestId('academic-subjects');
    const row = (await within(table).findByText('Data Structures')).closest('tr')!;
    expect(within(row).getByText('Inactive')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Status'), 'ACTIVE');
    expect(within(table).queryByText('Data Structures')).not.toBeInTheDocument();
    expect(within(table).getByText('Algorithms')).toBeInTheDocument();
  });

  it('scopes programs to the chosen department', async () => {
    signInAsAdmin();
    setMockDepartments([CS, { ...CS, id: 'd2', code: 'EE', name: 'Electrical' }]);
    setMockPrograms([BTCSE, { ...BTCSE, id: 'p2', departmentId: 'd2', code: 'BTEE', name: 'B.Tech EE' }]);
    const user = userEvent.setup();
    renderWithProviders(<AcademicStructurePage />);
    await openTab(/Programs/);
    expect(await screen.findByText('B.Tech EE')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Department scope'), DEPT_ID);
    expect(screen.queryByText('B.Tech EE')).not.toBeInTheDocument();
    expect(screen.getByText('B.Tech CSE')).toBeInTheDocument();
  });
});
