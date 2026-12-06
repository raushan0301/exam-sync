import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  ENROLLMENT_REQUESTS,
  setMockBatches,
  setMockDepartments,
  setMockEnrollments,
  setMockPrograms,
  setMockStudents,
  setMockSubjects,
  VALID_ACCESS_TOKEN,
  VALID_REFRESH_TOKEN,
} from './msw/handlers';
import AdminEnrollmentsPage from '@/app/admin/people/enrollments/page';

const NOW = '2026-01-01T00:00:00.000Z';
const YEAR = String(new Date().getFullYear());

function seed() {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
  setMockDepartments([{ id: 'd1', name: 'Computer Science', code: 'CS', status: 'ACTIVE', metadata: null, createdAt: NOW, updatedAt: NOW }]);
  setMockPrograms([{ id: 'p1', departmentId: 'd1', name: 'B.Tech CSE', code: 'BTCSE', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW }]);
  setMockBatches([
    { id: 'b1', programId: 'p1', year: '2024', section: '3C', subsection: '3C11', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
    { id: 'b2', programId: 'p1', year: '2024', section: '3C', subsection: '3C12', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW },
  ]);
  setMockSubjects([
    {
      id: 'sub1',
      departmentId: 'd1',
      programId: 'p1',
      code: 'CS301',
      name: 'Operating Systems',
      credits: 4,
      isActive: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
  setMockStudents([
    {
      id: 's1',
      userId: 'u1',
      name: 'Asha Rao',
      programId: 'p1',
      batchId: 'b1',
      rollNumber: '24CS001',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 's2',
      userId: 'u2',
      name: 'Bilal Khan',
      programId: 'p1',
      batchId: 'b1',
      rollNumber: '24CS002',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 's3',
      userId: 'u3',
      name: 'Chitra Iyer',
      programId: 'p1',
      batchId: 'b2',
      rollNumber: '24CS003',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
  // Bilal is already on CS301 for this term.
  setMockEnrollments([{ id: 'e1', studentId: 's2', subjectId: 'sub1', batchId: 'b1', academicYear: YEAR, semester: 1 }]);
}

describe('Admin > Enrollments (screen 41)', () => {
  it('enrolls the ready students of the chosen sections in one bulk request, skipping those already enrolled', async () => {
    seed();
    const user = userEvent.setup();
    renderWithProviders(<AdminEnrollmentsPage />);

    await user.click(await screen.findByRole('radio', { name: /CS301/ }));
    await user.click(screen.getByRole('button', { name: /3C11/ }));
    await user.click(screen.getByRole('button', { name: /3C12/ }));

    const card = screen.getByTestId('enroll-students');
    expect(await within(card).findByText('Students in 3C11 & 3C12 (3 total)')).toBeInTheDocument();
    expect(await within(card).findByText('2 selectable · 1 already enrolled')).toBeInTheDocument();
    expect(within(card).getByRole('checkbox', { name: 'Select Bilal Khan' })).toBeDisabled();
    expect(within(card).getByText('Already enrolled')).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: `Enroll 2 students in CS301 (${YEAR}, Sem 1)` }));

    expect(await screen.findByText(/Enrolled 2/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 skipped (already enrolled)');
    expect(ENROLLMENT_REQUESTS).toEqual([{ path: '/enrollments/bulk', rows: 2 }]);
  });

  it('lets a student be left out before enrolling', async () => {
    seed();
    const user = userEvent.setup();
    renderWithProviders(<AdminEnrollmentsPage />);

    await user.click(await screen.findByRole('radio', { name: /CS301/ }));
    await user.click(screen.getByRole('button', { name: /3C11/ }));
    const card = screen.getByTestId('enroll-students');
    await user.click(await within(card).findByRole('checkbox', { name: 'Select Asha Rao' }));

    expect(within(card).getByText('0 selected · 1 already enrolled')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Enroll 0 students/ })).toBeDisabled();
  });

  it('lists current enrollments and drops one after confirmation', async () => {
    seed();
    const user = userEvent.setup();
    renderWithProviders(<AdminEnrollmentsPage />);

    await user.click(screen.getByRole('tab', { name: 'Current enrollments' }));
    const table = await screen.findByTestId('current-enrollments');
    expect(await within(table).findByText('Bilal Khan')).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Drop' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Drop' }));

    // The list shows Enrolled by default, so the dropped row leaves it.
    await waitFor(() => expect(within(table).queryByText('Bilal Khan')).not.toBeInTheDocument());
  });
});
